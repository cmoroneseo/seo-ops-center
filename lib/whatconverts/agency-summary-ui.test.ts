import { readFileSync } from 'node:fs';
import { parse } from 'postcss';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Clients } from '@/components/approved/Clients';
import { Delta, Spark, fmt } from '@/components/approved/Graph';
import { calendarSpan } from '@/components/approved/Leads';

const covered = { syncStatus: 'ok', isWindowCovered: true, totalLeads: 7, organicLeads: 5, gbpLeads: 2, aiLeads: 0, qualifiedCalls: 3 };
const data = { connected: true, clients: {
    alpha: covered,
    beta: { ...covered, totalLeads: 0, organicLeads: 0, gbpLeads: 0, aiLeads: 0, qualifiedCalls: 0 },
    gap: { syncStatus: 'ok', isWindowCovered: false },
    invalid: { syncStatus: 'invalid_profile_410' },
    error: { syncStatus: 'error' },
    new: { syncStatus: 'never_synced' },
} };
const stats = ['alpha', 'unmapped', 'beta', 'gap', 'invalid', 'error', 'new'].map((clientId, i) => ({
    clientId, i, name: clientId.toUpperCase(), value: 100 - i, a: [1, i + 2], change: i + 1,
}));

async function mount(t: TestContext) {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/workspace' });
    const globals = { React, self: dom.window, window: dom.window, document: dom.window.document,
        localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage, IS_REACT_ACT_ENVIRONMENT: true };
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, globals);
    localStorage.setItem('seo-ops-views-org:user:Clients', JSON.stringify([
        { name: 'Legacy', value: { hidden: [1], density: 'Compact', sort: 3, asc: false, query: '', days: 28 } },
    ]));
    const calls: { url: string; resolve: (response: Response) => void }[] = [];
    t.mock.method(globalThis, 'fetch', (url: string) => new Promise<Response>(resolve => calls.push({ url, resolve })));
    const container = document.getElementById('root')!;
    const root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        dom.window.close();
        for (const key of Object.keys(globals)) {
            if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
    const visits: number[] = [];
    const render = async (days = 28, organizationId = 'org') => act(async () => root.render(createElement(Clients, {
        stats, organizationId, days, storageKey: 'org:user', Logo: () => null, Delta, Spark, fmt,
        go: (_: number, i: number) => visits.push(i), changeDays: () => {},
    })));
    const respond = async (body: unknown, status = 200, index = calls.length - 1) =>
        act(async () => calls[index].resolve(Response.json(body, { status })));
    await render();
    const headers = () => [...container.querySelectorAll('.head button')].map(b => b.textContent);
    const links = () => [...container.querySelectorAll<HTMLAnchorElement>('.row.client a')];
    const cell = (id: string) => container.querySelector<HTMLAnchorElement>('a[href^="/workspace/' + id + '?"]')!;
    const sort = async () => act(async () => container.querySelector<HTMLButtonElement>('.head button:last-child')!.click());
    return { container, calls, visits, render, respond, headers, links, cell, sort };
}

test('one calendar request, visible counts and reasons, independent keyboard targets, and nulls last both ways', async t => {
    const { container, calls, visits, respond, headers, links, cell, sort } = await mount(t);
    assert.deepEqual(headers(), ['Client', 'Organic clicks', 'Change', 'Trend (28d)', 'SEO Leads']);
    assert.equal(calls[0].url, '/api/whatconverts/summary?' + new URLSearchParams({ organizationId: 'org', ...calendarSpan(28) }));
    assert.ok(links().every(link => link.textContent === '—' && link.title.includes('Loading')));
    await respond(data);
    assert.equal(cell('alpha').textContent, '7');
    assert.equal(cell('alpha').title, 'Organic 5 · GBP 2 · Qualified calls 3');
    assert.doesNotMatch(cell('alpha').title, /AI /);
    assert.equal(cell('alpha').getAttribute('href'), '/workspace/alpha?source=leads');
    assert.equal(cell('beta').textContent, '0');
    assert.match(cell('beta').title, /Organic 0 · GBP 0/);
    for (const [id, reason] of Object.entries({ unmapped: /mapped/, gap: /window/, invalid: /410/, error: /failed/, new: /never/ })) {
        assert.equal(cell(id).textContent, '—');
        assert.match(cell(id).title, reason);
    }
    assert.equal(container.querySelector('button a, a button'), null);
    const button = container.querySelector<HTMLButtonElement>('.clientMain')!;
    assert.match(button.textContent!, /ALPHA100/);
    assert.ok(button.querySelector('.spark'));
    button.click();
    assert.deepEqual(visits, [0]);
    await sort();
    assert.deepEqual(links().map(a => a.textContent), ['0', '7', '—', '—', '—', '—', '—']);
    await sort();
    assert.deepEqual(links().map(a => a.textContent), ['7', '0', '—', '—', '—', '—', '—']);
    assert.equal(calls.length, 1);
});

test('prior saved views retain hidden clicks and trend sorting, and hiding leads leaves the client button intact', async t => {
    const { container, respond, headers, links } = await mount(t);
    await respond(data);
    const saved = container.querySelector<HTMLSelectElement>('[aria-label="Saved views"]')!;
    saved.value = 'Legacy';
    await act(async () => { saved.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.deepEqual(headers(), ['Client', 'Change', 'Trend (28d)', 'SEO Leads']);
    assert.equal(container.querySelector('.head .ordered')?.textContent, 'Trend (28d)');
    assert.match(container.querySelector('.clientMain')!.textContent!, /^NEW/);
    const hide = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[4];
    await act(async () => hide.click());
    assert.deepEqual(headers(), ['Client', 'Change', 'Trend (28d)']);
    assert.equal(links().length, 0);
    assert.equal(container.querySelectorAll('.clientMain').length, stats.length);
});

test('range and organization changes drop stale results, and disconnection, 403 and 503 preserve the list', async t => {
    const { render, respond, calls, links, cell, container } = await mount(t);
    await render(7);
    assert.equal(calls[1].url, '/api/whatconverts/summary?' + new URLSearchParams({ organizationId: 'org', ...calendarSpan(7) }));
    await respond(data, 200, 0);
    assert.equal(cell('alpha').textContent, '—');
    await respond(data);
    assert.equal(cell('alpha').getAttribute('href'), '/workspace/alpha?source=leads&days=7');
    assert.equal(cell('alpha').textContent, '7');
    await render(7, 'other');
    assert.equal(cell('alpha').textContent, '—');
    await respond({ ...data, connected: false });
    assert.ok(links().every(link => link.textContent === '—' && /not connected/.test(link.title)));
    for (const status of [403, 503]) {
        await render(28, 'org-' + status);
        await respond({}, status);
        assert.ok(links().every(link => link.textContent === '—' && /Unable/.test(link.title)));
        assert.equal(container.querySelectorAll('.clientMain').length, stats.length);
        assert.match(container.querySelector('.clientMain')!.textContent!, /ALPHA100/);
    }
});

test('SEO Leads tooltip includes AI only when the earned AI count is above zero', async t => {
    const { respond, cell } = await mount(t);
    await respond({ connected: true, clients: {
        alpha: { ...covered, totalLeads: 8, aiLeads: 1 },
        beta: { ...covered, totalLeads: 0, organicLeads: 0, gbpLeads: 0, aiLeads: 0, qualifiedCalls: 0 },
    } });
    assert.equal(cell('alpha').textContent, '8');
    assert.equal(cell('alpha').title, 'Organic 5 · GBP 2 · AI 1 · Qualified calls 3');
    assert.doesNotMatch(cell('beta').title, /AI /);
});

test('the Trend sparkline has extra right padding only beside the SEO Leads column', async t => {
    const { container, respond, headers } = await mount(t);
    await respond(data);
    const css = parse(readFileSync('app/(dashboard)/approved.css', 'utf8'));
    const style = document.createElement('style');
    // jsdom does not yet implement @scope. Apply the scoped client list rules directly.
    css.walkRules(rule => {
        if (rule.selector.includes('.clientList')) style.textContent += rule.toString();
    });
    document.head.append(style);
    const gap = () => window.getComputedStyle(container.querySelector('.clientMain .spark')!).paddingRight;
    assert.deepEqual(headers().slice(-2), ['Trend (28d)', 'SEO Leads']);
    assert.ok(parseFloat(gap()) >= 8);
    await act(async () => container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[4].click());
    assert.equal(headers().at(-1), 'Trend (28d)');
    assert.ok(!parseFloat(gap()));
});
