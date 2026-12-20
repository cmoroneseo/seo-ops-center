import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { PortalHome } from '@/components/portal/PortalHome';
import { PortalLeadsSummary } from '@/components/portal/PortalLeadsSummary';
import { PortalViewProvider } from '@/components/portal/PortalViewContext';
import type { PortalLeads } from './leads';

const one = { total: 3, calls: 1, forms: 1, textMessages: 1, qualifiedCalls: 1 };
const leads: PortalLeads = {
    start: '2026-02-10', end: '2026-03-09',
    kpis: { total: { total: 6, calls: 2, forms: 2, textMessages: 2, qualifiedCalls: 2 },
        organic: one, gbp: one, ai: { total: 0, calls: 0, forms: 0, textMessages: 0, qualifiedCalls: 0 },
        answerRate: 1, qualifiedRate: 1 },
    deltas: { total: 2, organic: -1, gbp: 3, ai: 0, answerRate: 0.125, qualifiedRate: 0 },
    trend: [{ date: '2026-02-10', organic: 3, gbp: 3, ai: 0 }, { date: '2026-02-11', organic: 0, gbp: 0, ai: 0 }],
};

function render(summary: PortalLeads | null, preview = false) {
    const home = createElement(PortalHome, {
        waiting: [], shipped: [], inProgress: [], performance: [], latestReport: null, update: null,
        plan: { shared: false, title: 'SEO Plan', steps: [], items: [], state: 'hidden', askedAgain: false, feedback: [] },
        today: '2026-03-10', clientName: 'Example', managerName: 'Team', analyticsShared: false, leads: summary, revenue: null,
    });
    const html = renderToStaticMarkup(createElement(PortalViewProvider, {
        value: { basePath: preview ? '/portal-preview/example' : '/portal', readOnly: preview,
            pilot: preview, clientName: 'Example', agency: 'Agency' },
    }, home));
    return JSDOM.fragment(html).querySelector('section[aria-labelledby="leads-heading"]');
}

test.before(() => { Object.assign(globalThis, { React }); });
test.after(() => { Reflect.deleteProperty(globalThis, 'React'); });

test('portal and read-only preview show only the summary, with accessible daily counts and signed comparisons', () => {
    for (const preview of [false, true]) {
        assert.equal(render(null, preview), null);
        const panel = render(leads, preview);
        assert.ok(panel);
        assert.match(panel.textContent!, /Organic & GBP Leads/);
        assert.match(panel.textContent!, /Feb 10, 2026 – Mar 9, 2026 PT/);
        assert.deepEqual([...panel.querySelectorAll('dt')].map(el => el.textContent),
            ['Total SEO Leads', 'Organic SEO', 'GBP', 'Call answer rate']);
        assert.deepEqual([...panel.querySelectorAll('[title="Change from previous period"]')].map(el => el.textContent),
            ['+2', '-1', '+3', '+12.5 pp', '0 pp']);
        assert.match(panel.textContent!, /1 call · 1 form · 1 text\b/);
        assert.match(panel.textContent!, /1 qualified call\b/);
        assert.match(panel.textContent!, /2 calls · 2 forms · 2 texts\b/);
        assert.match(panel.textContent!, /2 qualified calls/);
        assert.deepEqual([...panel.querySelectorAll('details tbody tr')].map(row =>
            [...row.children].map(cell => cell.textContent)), [['Feb 10, 2026', '3', '3'], ['Feb 11, 2026', '0', '0']]);
        assert.doesNotMatch(panel.outerHTML, /Sync now|Backfill|Track page|Untracked|410|error|\/workspace|WhatConverts|Recent SEO Leads|Lead-Driving Pages/i);
        assert.doesNotMatch(panel.textContent!, /AI Search/);
        assert.equal(panel.querySelector('a, button, [role=alert]'), null);
    }
});

test('portal shows the AI Search card, purple series and daily column only when AI leads are present', () => {
    const withAi: PortalLeads = {
        ...leads,
        kpis: { ...leads.kpis, total: { total: 7, calls: 2, forms: 3, textMessages: 2, qualifiedCalls: 2 },
            ai: { total: 1, calls: 0, forms: 1, textMessages: 0, qualifiedCalls: 0 } },
        deltas: { ...leads.deltas, total: 3, ai: 1 },
        trend: [{ date: '2026-02-10', organic: 3, gbp: 3, ai: 1 }, { date: '2026-02-11', organic: 0, gbp: 0, ai: 0 }],
    };
    const panel = render(withAi);
    assert.ok(panel);
    assert.deepEqual([...panel.querySelectorAll('dt')].map(el => el.textContent),
        ['Total SEO Leads', 'Organic SEO', 'GBP', 'AI Search', 'Call answer rate']);
    assert.match(panel.textContent!, /AI Search/);
    assert.deepEqual([...panel.querySelectorAll('details thead th')].map(el => el.textContent),
        ['Date (PT)', 'Organic SEO', 'GBP', 'AI Search']);
    assert.deepEqual([...panel.querySelectorAll('details tbody tr')].map(row =>
        [...row.children].map(cell => cell.textContent)), [['Feb 10, 2026', '3', '3', '1'], ['Feb 11, 2026', '0', '0', '0']]);
    assert.doesNotMatch(panel.outerHTML, /Sync now|Backfill|Track page|Untracked|410|error|\/workspace|WhatConverts/i);
});

test('no prior coverage renders dashes, preserving measured zero counts and unavailable rates', () => {
    const zero = { total: 0, calls: 0, forms: 0, textMessages: 0, qualifiedCalls: 0 };
    const panel = render({ ...leads, kpis: { total: zero, organic: zero, gbp: zero, ai: zero, answerRate: null, qualifiedRate: null },
        deltas: { total: null, organic: null, gbp: null, ai: null, answerRate: null, qualifiedRate: null },
        trend: [{ date: leads.start, organic: 0, gbp: 0, ai: 0 }] });
    assert.ok(panel);
    assert.match(panel.textContent!, /0 calls · 0 forms · 0 texts/);
    assert.match(panel.textContent!, /0 qualified calls/);
    assert.match(panel.textContent!, /Previous period unavailable/);
    assert.deepEqual([...panel.querySelectorAll('[title="Change from previous period"]')].map(el => el.textContent),
        ['—', '—', '—', '—', '—']);
    assert.doesNotMatch(panel.textContent!, /0%/);
});

test('the daily chart stacks both channels in one bar and the table expands on demand', async t => {
    const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
    const { window } = dom;
    window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 720, 190);
    const globals = {
        window, document: window.document, HTMLElement: window.HTMLElement, SVGElement: window.SVGElement,
        Element: window.Element, requestAnimationFrame: window.requestAnimationFrame.bind(window),
        cancelAnimationFrame: window.cancelAnimationFrame.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
        ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    };
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, globals);
    const root = createRoot(document.getElementById('root')!);
    t.after(() => {
        act(() => root.unmount());
        window.close();
        for (const key of Object.keys(globals)) {
            if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
    await act(async () => root.render(createElement(PortalLeadsSummary, { leads })));
    const bars = [...document.querySelectorAll('.recharts-bar-rectangle path')];
    assert.equal(bars.length, 2);
    const [organic, gbp] = bars;
    assert.equal(organic.getAttribute('x'), gbp.getAttribute('x'));
    assert.ok(Number(gbp.getAttribute('height')) > 0);
    assert.equal(Number(organic.getAttribute('y')), Number(gbp.getAttribute('y')) + Number(gbp.getAttribute('height')));
    assert.doesNotMatch(document.body.textContent!, /AI Search/);
    const details = document.querySelector('details')!;
    assert.equal(details.open, false);
    details.querySelector('summary')!.click();
    assert.equal(details.open, true);
    assert.equal(details.querySelectorAll('tbody tr').length, leads.trend.length);
});

test('the daily chart stacks AI Search above GBP when AI leads are present', async t => {
    const withAi: PortalLeads = {
        ...leads,
        kpis: { ...leads.kpis, ai: { total: 1, calls: 0, forms: 1, textMessages: 0, qualifiedCalls: 0 } },
        trend: [{ date: '2026-02-10', organic: 3, gbp: 3, ai: 1 }, { date: '2026-02-11', organic: 0, gbp: 0, ai: 0 }],
    };
    const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
    const { window } = dom;
    window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 720, 190);
    const globals = {
        window, document: window.document, HTMLElement: window.HTMLElement, SVGElement: window.SVGElement,
        Element: window.Element, requestAnimationFrame: window.requestAnimationFrame.bind(window),
        cancelAnimationFrame: window.cancelAnimationFrame.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
        ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    };
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, globals);
    const root = createRoot(document.getElementById('root')!);
    t.after(() => {
        act(() => root.unmount());
        window.close();
        for (const key of Object.keys(globals)) {
            if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
    await act(async () => root.render(createElement(PortalLeadsSummary, { leads: withAi })));
    const bars = [...document.querySelectorAll('.recharts-bar-rectangle path')];
    assert.equal(bars.length, 3);
    assert.match(document.body.textContent!, /AI Search/);
});
