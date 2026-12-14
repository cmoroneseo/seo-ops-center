import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { compareChange, stats } from '../../components/approved/useSearch';
import { Delta } from '../../components/approved/Graph';
import { assembleDashboard, type AggregateClient } from '../agency-dashboard/portfolio';
import { dashboardWindow } from '../agency-dashboard/range';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

// The Change column on Overview "Client performance" and the Clients list reads
// stats(card, days, prior). These fixtures go through the same assembleDashboard
// that builds the agency total, so client and agency share windows and days.

const asOf = '2026-03-28';
const DAYS = 28;

function totals(clicks: number, days = DAYS) {
    return { clicks, impressions: clicks * 20, positionWeight: 8 * clicks * 20, days };
}

function model(rows: Array<{ id: string; current: number | null; previous: number | null; currentDays?: number; previousDays?: number; incomplete?: boolean }>) {
    const aggregates: AggregateClient[] = rows.map(row => ({
        clientId: row.id,
        current: row.current == null ? null : totals(row.current, row.currentDays),
        previous: row.previous == null ? null : totals(row.previous, row.previousDays),
        series: [],
        queries: [],
        incomplete: row.incomplete ?? false,
    }));
    return assembleDashboard({
        range: '28d',
        window: dashboardWindow('28d', asOf),
        asOf,
        freshness: { latestDataDate: asOf, latestImportedAt: null, settling: false },
        clients: rows.map(row => ({ id: row.id, name: row.id, domain: row.id + '.test', property: 'sc-domain:' + row.id + '.test', syncStatus: 'active', lastSyncedAt: '2026-03-28T10:00:00Z' })),
        aggregates,
    });
}

type Model = ReturnType<typeof model>;
const clicks = (m: Model, id: string, prior?: Model) =>
    stats(m.cards.find(c => c.clientId === id)!, DAYS, prior?.cards.find(c => c.clientId === id))[0];
const near = (actual: number | null, expected: number) => actual != null && Math.abs(actual - expected) < 1e-9;
const cell = (row: ReturnType<typeof clicks>) =>
    renderToStaticMarkup(createElement(Delta, { value: row.change, reason: row.changeReason, preliminary: row.preliminary }));
/** Text a sighted reader sees: parses the markup, drops screen-reader-only elements, keeps the text. */
const visibleText = (html: string) => {
    const fragment = JSDOM.fragment(html);
    for (const hidden of fragment.querySelectorAll('.sr-only')) hidden.remove();
    return fragment.textContent ?? '';
};

test('a comparable client shows its percent change with the correct sign and no label', () => {
    const m = model([{ id: 'up', current: 120, previous: 100 }, { id: 'down', current: 75, previous: 100 }]);
    const up = clicks(m, 'up');
    assert.equal(up.changeReason, null);
    assert.equal(up.preliminary, false);
    assert.ok(near(up.change, 20));
    const down = clicks(m, 'down');
    assert.ok(near(down.change, -25));
    assert.match(cell(up), /\+\s*20\.0\s*%/);
    assert.match(cell(down), /class="delta down"[^>]*>↘\s*-25\.0%/);
    assert.doesNotMatch(cell(up), /preliminary/);
});

test('the change does not depend on the separate previous-period request', () => {
    // The gate once read the previous-period response. When it failed or its buckets
    // did not line up, every row showed a dash next to a working agency total.
    const m = model([{ id: 'a', current: 110, previous: 100 }]);
    const row = clicks(m, 'a', undefined);
    assert.equal(row.changeReason, null);
    assert.ok(near(row.change, 10));
});

test('a preliminary current window shows its change with a visible preliminary label', () => {
    const m = model([{ id: 'fresh', current: 88, previous: 100, incomplete: true }]);
    const row = clicks(m, 'fresh');
    assert.ok(near(row.change, -12));
    assert.equal(row.preliminary, true);
    assert.equal(row.changeReason, null);
    const html = cell(row);
    assert.match(visibleText(html), /↘\s*-12\.0%·\s*preliminary/);
    assert.match(html, /data-change-preliminary/);
    // The chart tiles keep their existing rule: no figure over settling days.
    assert.equal(row.delta, null);
    assert.equal(row.status, 'Preliminary data');
});

test('a preliminary previous window shows its change with the label too', () => {
    const m = model([{ id: 'a', current: 115, previous: 100 }]);
    const prior = model([{ id: 'a', current: 100, previous: 90, incomplete: true }]);
    const row = clicks(m, 'a', prior);
    assert.ok(near(row.change, 15));
    assert.equal(row.preliminary, true);
    assert.match(visibleText(cell(row)), /\+\s*15\.0%·\s*preliminary/);
});

test('preliminary and partial together is a dash: the partial window wins', () => {
    const m = model([{ id: 'both', current: 40, previous: 100, currentDays: 20, incomplete: true }]);
    const row = clicks(m, 'both');
    assert.equal(row.change, null);
    assert.equal(row.preliminary, false);
    assert.equal(row.changeReason, 'Partial coverage · 20/28 days');
    const html = cell(row);
    assert.match(html, /title="Partial coverage · 20\/28 days"/);
    assert.doesNotMatch(visibleText(html), /preliminary|\d/);
});

test('a partial current window alone is a dash with its reason, never a false drop', () => {
    const m = model([{ id: 'partial', current: 40, previous: 100, currentDays: 20 }]);
    const row = clicks(m, 'partial');
    assert.equal(row.change, null);
    assert.equal(row.changeReason, 'Partial coverage · 20/28 days');
    assert.equal(visibleText(cell(row)), '—');
});

test('missing, short and zero previous windows are dashes, even when preliminary', () => {
    const m = model([
        { id: 'missing', current: 90, previous: null, incomplete: true },
        { id: 'short', current: 90, previous: 40, previousDays: 12, incomplete: true },
        { id: 'zero', current: 50, previous: 0, incomplete: true },
    ]);
    const reasons = { missing: 'Previous period unavailable', short: 'Not enough history', zero: 'Previous period was zero' };
    for (const [id, reason] of Object.entries(reasons)) {
        const row = clicks(m, id);
        assert.equal(row.change, null, id);
        assert.equal(row.preliminary, false, id);
        assert.equal(row.changeReason, reason, id);
        const html = cell(row);
        assert.equal(visibleText(html), '—', id);
        assert.doesNotMatch(html, /Infinity|NaN/, id);
    }
});

test('preliminary changes sort by value with measured ones and dashes stay last', () => {
    const m = model([
        { id: 'measured-up', current: 120, previous: 100 },
        { id: 'prelim-down', current: 70, previous: 100, incomplete: true },
        { id: 'partial', current: 40, previous: 100, currentDays: 20 },
        { id: 'prelim-up', current: 105, previous: 100, incomplete: true },
        { id: 'missing', current: 90, previous: null },
    ]);
    const rows = m.cards.map(card => ({ id: card.clientId, ...stats(card, DAYS)[0] }));
    const order = (direction: 1 | -1) => [...rows].sort((a, b) => compareChange(a.change, b.change, direction)).map(r => r.id);
    assert.deepEqual(order(-1).slice(0, 3), ['measured-up', 'prelim-up', 'prelim-down']);
    assert.deepEqual(order(1).slice(0, 3), ['prelim-down', 'prelim-up', 'measured-up']);
    for (const direction of [1, -1] as const) assert.deepEqual(new Set(order(direction).slice(3)), new Set(['partial', 'missing']));
});

test('per-client changes agree with the agency total, preliminary clients included', () => {
    const rows = [
        { id: 'north', current: 13200, previous: 11900 },
        { id: 'harbor', current: 5300, previous: 6100, incomplete: true },
        { id: 'bright', current: 5600, previous: 5400, incomplete: true },
    ];
    const m = model(rows);
    assert.equal(m.pairedClients, rows.length);
    const agency = m.kpis.clicks.change! * 100;
    let weighted = 0;
    for (const row of rows) {
        const client = clicks(m, row.id);
        assert.equal(client.changeReason, null, row.id);
        assert.equal(client.preliminary, row.incomplete === true, row.id);
        assert.equal(Math.sign(client.change!), Math.sign(row.current - row.previous), row.id);
        weighted += row.previous * client.change!;
    }
    const total = rows.reduce((sum, row) => sum + row.previous, 0);
    assert.ok(near(weighted / total, agency), `${weighted / total} vs ${agency}`);
    assert.ok(near(agency, 100 * (24100 - 23400) / 23400));
});
