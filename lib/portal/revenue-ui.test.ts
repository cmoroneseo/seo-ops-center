import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { PortalHome } from '@/components/portal/PortalHome';
import { PortalViewProvider } from '@/components/portal/PortalViewContext';
import type { PortalRevenue } from './revenue';

const channels = { organic_search: 1000, organic_shopping: 150, ai_assistant: 50 };
const revenue: PortalRevenue = {
    start: '2026-10-04', end: '2026-10-31', channels,
    kpis: { revenue: 1200, purchases: 4, aov: 300 },
    deltas: { revenue: 12.5, purchases: -10, aov: 25 },
    trend: [{ date: '2026-10-04', ...channels }],
    products: [{ name: 'Boots', units: 3, revenue: 450.5 }],
};

function home(summary: PortalRevenue | null, preview = false) {
    const page = createElement(PortalHome, {
        waiting: [], shipped: [], inProgress: [], performance: [], latestReport: null, update: null,
        plan: { shared: false, title: 'SEO Plan', steps: [], items: [], state: 'hidden', askedAgain: false, feedback: [] },
        today: '2026-11-01', clientName: 'Example', managerName: 'Team', analyticsShared: false,
        leads: null, revenue: summary,
    });
    return createElement(PortalViewProvider, {
        value: { basePath: preview ? '/portal-preview/example' : '/portal', readOnly: preview,
            pilot: false, clientName: 'Example', agency: 'Agency' },
    }, page);
}

function render(summary: PortalRevenue | null, preview = false) {
    return JSDOM.fragment(renderToStaticMarkup(home(summary, preview))).querySelector('section[aria-labelledby="revenue-heading"]');
}

test.before(() => { Object.assign(globalThis, { React }); });
test.after(() => { Reflect.deleteProperty(globalThis, 'React'); });

test('portal and preview show read-only SEO revenue, daily values and top products only when eligible', () => {
    for (const preview of [false, true]) {
        assert.equal(render(null, preview), null);
        const panel = render(revenue, preview);
        assert.ok(panel);
        const texts = (selector: string) => [...panel.querySelectorAll(selector)].map(el => el.textContent);
        assert.equal(panel.querySelector('h2')?.textContent, 'SEO Revenue');
        assert.match(panel.querySelector('.portal-panel-description')!.textContent!, /Oct 4, 2026 – Oct 31, 2026 PT.*previous 28 days/);
        assert.deepEqual(texts('.portal-lead-metrics dt'), ['Total SEO Revenue ($)', 'Purchases', 'Avg Order Value (AOV)', 'Revenue by channel']);
        assert.deepEqual(texts('.portal-metric-value'), ['$1,200.00', '4', '$300.00']);
        assert.deepEqual(texts('[title="Change from previous period"]'), ['+12.5%', '-10%', '+25%']);
        assert.deepEqual(texts('dl > div:last-child strong'), ['$1,000.00', '$150.00', '$50.00']);
        assert.equal(panel.querySelector('summary')?.textContent, 'View daily revenue');
        assert.equal(panel.querySelector('details caption')?.textContent, 'Daily revenue by channel');
        assert.deepEqual(texts('details thead th'), ['Date (PT)', 'Organic Search', 'Organic Shopping', 'AI Assistant']);
        assert.deepEqual(texts('details tbody tr > *'), ['Oct 4, 2026', '$1,000.00', '$150.00', '$50.00']);
        assert.equal(panel.querySelector('table:not(details table) caption')?.textContent, 'Top Products Sold');
        assert.deepEqual(texts('table:not(details table) thead th'), ['Product', 'Units Sold', 'SEO Revenue']);
        assert.deepEqual(texts('table:not(details table) tbody tr > *'), ['Boots', '3', '$450.50']);
        assert.equal(panel.querySelector('button, a, [role=alert]'), null);
        assert.doesNotMatch(panel.outerHTML, /sync|backfill|track page|\/workspace|--violet|--series|--teal|paid|direct|referral|email/i);
    }
});

test('an empty current window preserves zeroes and dashes and omits the products table', () => {
    const zero = { organic_search: 0, organic_shopping: 0, ai_assistant: 0 };
    const panel = render({
        ...revenue, kpis: { revenue: 0, purchases: 0, aov: null }, deltas: { revenue: null, purchases: null, aov: null },
        channels: zero, trend: [{ date: revenue.start, ...zero }], products: [],
    });
    assert.ok(panel);
    assert.deepEqual([...panel.querySelectorAll('.portal-metric-value')].map(el => el.textContent), ['$0.00', '0', '—']);
    assert.deepEqual([...panel.querySelectorAll('[title="Change from previous period"]')].map(el => el.textContent), ['—', '—', '—']);
    assert.equal(panel.querySelectorAll('table').length, 1);
    assert.doesNotMatch(panel.textContent!, /NaN|Infinity|Top Products Sold/);
});

test('the three stacked bars use the portal chart colors and daily revenue expands on demand', async t => {
    const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
    const { window } = dom;
    window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 720, 190);
    const globals = {
        window, self: window, document: window.document, HTMLElement: window.HTMLElement, SVGElement: window.SVGElement,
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
    await act(async () => root.render(home(revenue)));
    const bars = [...document.querySelectorAll('.recharts-bar-rectangle path')];
    assert.deepEqual(bars.map(bar => bar.getAttribute('fill')), ['var(--chart-1)', 'var(--chart-3)', 'var(--chart-4)']);
    assert.equal(new Set(bars.map(bar => bar.getAttribute('x'))).size, 1);
    for (const color of [1, 3, 4]) assert.ok(document.querySelector('.bg-chart-' + color));
    const details = document.querySelector('section[aria-labelledby="revenue-heading"] details') as HTMLDetailsElement;
    assert.equal(details.open, false);
    details.querySelector('summary')!.click();
    assert.equal(details.open, true);
});
