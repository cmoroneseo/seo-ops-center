import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { stats } from '../../components/approved/useSearch';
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

const clicks = (m: ReturnType<typeof model>, id: string, prior?: ReturnType<typeof model>) =>
    stats(m.cards.find(c => c.clientId === id)!, DAYS, prior?.cards.find(c => c.clientId === id))[0];

test('a comparable client shows its percent change with the correct sign', () => {
    const m = model([{ id: 'up', current: 120, previous: 100 }, { id: 'down', current: 75, previous: 100 }]);
    const up = clicks(m, 'up');
    assert.equal(up.status, null);
    assert.ok(Math.abs(up.delta! - 20) < 1e-9);
    const down = clicks(m, 'down');
    assert.equal(down.status, null);
    assert.ok(Math.abs(down.delta! + 25) < 1e-9);
    assert.match(renderToStaticMarkup(createElement(Delta, { value: up.delta, reason: up.status })), /\+\s*20\.0\s*%/);
    assert.match(renderToStaticMarkup(createElement(Delta, { value: down.delta, reason: down.status })), /class="delta down"[^>]*>↘\s*-25\.0%/);
});

test('the change does not depend on the separate previous-period request', () => {
    // Root cause: the gate read the previous-period response. When it failed or its
    // buckets did not line up, every row showed a dash next to a working agency total.
    const m = model([{ id: 'a', current: 110, previous: 100 }]);
    const without = clicks(m, 'a', undefined);
    assert.equal(without.status, null);
    assert.ok(Math.abs(without.delta! - 10) < 1e-9);
});

test('a partial current window is a dash with its reason, never a false drop', () => {
    const m = model([{ id: 'partial', current: 40, previous: 100, currentDays: 20 }]);
    const row = clicks(m, 'partial');
    assert.equal(row.delta, null);
    assert.equal(row.status, 'Partial coverage · 20/28 days');
    const html = renderToStaticMarkup(createElement(Delta, { value: row.delta, reason: row.status }));
    assert.match(html, /title="Partial coverage · 20\/28 days"/);
    assert.match(html, /—/);
    assert.doesNotMatch(html, />\s*0(\.0)?%?\s*</);
});

test('a preliminary current window is a dash with its reason', () => {
    const m = model([{ id: 'fresh', current: 90, previous: 100, incomplete: true }]);
    const row = clicks(m, 'fresh');
    assert.equal(row.delta, null);
    assert.equal(row.status, 'Preliminary data');
});

test('a missing or short previous window is a dash', () => {
    const m = model([
        { id: 'missing', current: 90, previous: null },
        { id: 'short', current: 90, previous: 40, previousDays: 12 },
    ]);
    assert.equal(clicks(m, 'missing').delta, null);
    assert.equal(clicks(m, 'missing').status, 'Previous period unavailable');
    assert.equal(clicks(m, 'short').delta, null);
    assert.equal(clicks(m, 'short').status, 'Not enough history');
});

test('zero previous clicks is a dash, not infinity', () => {
    const m = model([{ id: 'zero', current: 50, previous: 0 }]);
    const row = clicks(m, 'zero');
    assert.equal(row.delta, null);
    assert.equal(row.status, 'Previous period was zero');
    const html = renderToStaticMarkup(createElement(Delta, { value: row.delta, reason: row.status }));
    assert.doesNotMatch(html, /Infinity|NaN/);
    assert.match(html, /title="Previous period was zero"/);
});

test('a preliminary previous period response can withhold a change but never supply one', () => {
    const m = model([{ id: 'a', current: 110, previous: 100 }]);
    const prior = model([{ id: 'a', current: 100, previous: 90, incomplete: true }]);
    assert.equal(clicks(m, 'a', prior).delta, null);
    assert.equal(clicks(m, 'a', prior).status, 'Previous period preliminary');
});

test('per-client changes agree with the agency total when every client is comparable', () => {
    const rows = [
        { id: 'north', current: 13200, previous: 11900 },
        { id: 'harbor', current: 5300, previous: 6100 },
        { id: 'bright', current: 5600, previous: 5400 },
    ];
    const m = model(rows);
    assert.equal(m.pairedClients, rows.length);
    const agency = m.kpis.clicks.change! * 100;
    let weighted = 0;
    for (const row of rows) {
        const client = clicks(m, row.id);
        assert.equal(client.status, null, row.id);
        assert.equal(Math.sign(client.delta!), Math.sign(row.current - row.previous), row.id);
        weighted += row.previous * client.delta!;
    }
    const total = rows.reduce((sum, row) => sum + row.previous, 0);
    assert.ok(Math.abs(weighted / total - agency) < 1e-9, `${weighted / total} vs ${agency}`);
    assert.ok(Math.abs(agency - 100 * (24100 - 23400) / 23400) < 1e-9);
});
