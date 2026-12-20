import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { OrganizationContext } from '../../components/providers/organization-provider.tsx';
import type { ClientProject } from '../types.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const require = createRequire(import.meta.url);
require.extensions['.css'] = () => undefined;

const { SearchView } = require('../../components/approved/SearchView.tsx') as typeof import('../../components/approved/SearchView.tsx');

const organization = {
    id: 'org-1',
    name: 'Demo Agency',
    slug: 'demo',
    subscriptionStatus: 'active' as const,
    planType: 'starter',
    createdAt: '2026-01-01T00:00:00.000Z',
};

function client(): ClientProject {
    return {
        id: 'client-1',
        clientName: 'Northwind Heating',
        domain: 'https://www.example-hvac.test/',
        organizationId: 'org-1',
        status: 'active',
    } as ClientProject;
}

function mount(t: TestContext) {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'http://localhost/workspace/client-1',
        pretendToBeVisual: true,
    });
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.self = globalThis.window;
    globalThis.document = dom.window.document;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.Element = dom.window.Element;
    globalThis.Node = dom.window.Node;
    globalThis.SVGElement = dom.window.SVGElement;
    globalThis.localStorage = dom.window.localStorage;
    Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.requestIdleCallback = ((callback: IdleRequestCallback) =>
        setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 0 } as IdleDeadline), 0)) as typeof requestIdleCallback;
    globalThis.cancelIdleCallback = ((id: number) => clearTimeout(id)) as typeof cancelIdleCallback;
    const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const previousKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        container.remove();
        dom.window.close();
        if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
        else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
        if (previousKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousKey;
    });
    return { container, root };
}

function tree(current: ClientProject, query = '') {
    const router = {
        push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {},
    } as unknown as AppRouterInstance;
    return createElement(AppRouterContext.Provider, { value: router },
        createElement(PathnameContext.Provider, { value: '/workspace/' + current.id },
            createElement(SearchParamsContext.Provider, { value: new URLSearchParams(query) },
                createElement(OrganizationContext.Provider, {
                    value: {
                        organization,
                        memberships: [],
                        isLoading: false,
                        setOrganization() {},
                    },
                }, createElement(SearchView, {
                    client: current,
                    clients: [current],
                    showServicePages: true,
                })))));
}

function panelCount(container: HTMLElement) {
    return [...container.querySelectorAll('h2')].filter(heading => heading.textContent === 'Tracked pages').length;
}

test('the client search overview renders the service page panel once across re-renders', async t => {
    const { container, root } = mount(t);
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('availability')) return Response.json({ enabled: false });
        if (url.includes('/changes')) return Response.json({ items: [] });
        if (url.includes('url-results')) return Response.json({ connected: true, byId: {}, pages: [] });
        return Response.json({});
    });

    const current = client();
    await act(async () => { root.render(tree(current)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(panelCount(container), 1);
    assert.equal(container.querySelectorAll('h1').length, 1);

    for (let i = 0; i < 5; i++) {
        await act(async () => { root.render(tree(current)); });
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
        assert.equal(panelCount(container), 1, 're-render ' + (i + 1) + ' stacked another panel');
    }
    assert.match(container.textContent ?? '', /Active SEO Tests/);
    assert.match(container.textContent ?? '', /Tracked pages/);
    assert.match(container.textContent ?? '', /Track page performance/);
});

test('a non-Luxurious client workspace still shows the tracked pages tab', async t => {
    const { container, root } = mount(t);
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('availability')) return Response.json({ enabled: false });
        if (url.includes('/changes')) return Response.json({ items: [] });
        if (url.includes('url-results')) return Response.json({ connected: true, byId: {}, pages: [] });
        return Response.json({});
    });

    const current = client();
    await act(async () => { root.render(tree(current)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.match(container.textContent ?? '', /Tracked pages/);
    assert.equal([...container.querySelectorAll('button')].some(button => button.textContent === 'Tracked pages'), true);
});

const { Priorities } = require('../../components/approved/Priorities.tsx') as typeof import('../../components/approved/Priorities.tsx');
import { exampleDashboard } from '../agency-dashboard/fixture';

function prioritiesTree(full = true) {
    const model = exampleDashboard();
    const router = { push() {} } as unknown as AppRouterInstance;
    return createElement(AppRouterContext.Provider, { value: router },
        createElement(Priorities, {
            full, model, org: organization.id, userId: 'user', tasks: [],
            clients: model.cards.map(card => ({ ...client(), id: card.clientId, clientName: card.name })),
        }));
}

test('Priorities shows actionable tracked pages with the right client link and keeps wins and sparse pages out', async t => {
    const { container, root } = mount(t);
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return Response.json(['Needs CTR fix', 'Flat', 'Win', 'Too early'].map((verdict, i) => ({
            clientId: 'quiet', pageKey: 'quietstudio.example/' + i, title: 'Tracked URL ' + i,
            verdict, checkpoint: i ? 30 : 14, reason: i ? 'No clear lift after the edit.' : 'CTR below expected at position 4.',
        })));
    });
    await act(async () => root.render(prioritiesTree(false)));
    assert.equal(calls.length, 0);
    await act(async () => root.render(prioritiesTree()));
    assert.equal(calls.length, 1);
    assert.match(calls[0], /team=org-1/);
    const filter = container.querySelector<HTMLSelectElement>('[aria-label="Filter priorities by type"]')!;
    await act(async () => {
        filter.value = 'tracked-pages';
        filter.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>('.decisionScroll button'));
    assert.equal(items.length, 2);
    assert.match(items[0].textContent!, /Tracked URL 0/);
    assert.match(items[0].textContent!, /Needs CTR fix · 14d/);
    assert.match(items[1].textContent!, /Flat · 30d/);
    assert.doesNotMatch(container.textContent!, /Tracked URL [23]/);
    assert.match(container.textContent!, /CTR below expected at position 4/);
    assert.equal(container.querySelector('.decisionStep a')?.getAttribute('href'), '/workspace/quiet?source=tracked-pages');
    assert.ok(container.textContent?.includes('Create task'));
    globalThis.matchMedia = (() => ({ matches: false })) as typeof matchMedia;
    await act(async () => items[1].click());
    assert.match(container.querySelector('.decisionDetail')!.textContent!, /No clear lift after the edit/);
    await act(async () => Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Save for later')!.click());
    assert.match(container.querySelector('.decisionScroll')!.textContent!, /Tracked URL 1/);
    assert.doesNotMatch(container.querySelector('.decisionScroll')!.textContent!, /Tracked URL 0/);
});

test('tracked page failures leave the existing search priorities usable', async t => {
    const { container, root } = mount(t);
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
    await act(async () => root.render(prioritiesTree()));
    assert.match(container.textContent!, /Organic clicks fell/);
    assert.ok(container.querySelector('table[aria-label="Supporting data"]'));
});


test('both Leads URLs open the same workspace view with an independent calendar range', async t => {
    const { container, root } = mount(t);
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (String(url).includes('/whatconverts/leads')) {
            calls.push(String(url));
            return Response.json({ connected: true, syncStatus: 'unmapped', kpis: null });
        }
        return Response.json({ enabled: false });
    });
    for (const query of ['source=leads&days=90', 'tab=leads&start=2026-03-01&end=2026-03-07']) {
        await act(async () => root.render(tree(client(), query)));
        assert.match(container.textContent!, /Organic & GBP Leads/);
        assert.equal(container.querySelector('.deskNav [aria-current]')?.textContent, 'Leads');
        assert.equal(panelCount(container), 0);
    }
    const first = new URL(calls[0], 'http://localhost').searchParams;
    assert.equal(Date.parse(first.get('end')!) - Date.parse(first.get('start')!), 89 * 86400000);
    assert.match(calls[1], /start=2026-03-01&end=2026-03-07/);
});

test('unavailable revenue falls back to Overview, with no card or desktop/mobile nav entry', async t => {
    const { container, root } = mount(t);
    t.mock.method(globalThis, 'fetch', async () => Response.json({ available: false, enabled: false, items: [] }));
    await act(async () => root.render(tree(client(), 'source=seo-revenue')));
    assert.equal(container.querySelector('.deskNav [aria-current]')?.textContent, 'Overview');
    assert.equal(panelCount(container), 1);
    assert.doesNotMatch(container.textContent!, /SEO Revenue/);
    assert.ok(container.textContent?.includes('SEO Leads'));
});

test('SEO Revenue card and nav open the staff view with earned trend, products and tracking', async t => {
    const { container, root } = mount(t);
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    const globals = {
        requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout,
        ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    };
    Object.assign(globalThis, globals);
    t.after(() => {
        for (const key of Object.keys(globals)) {
            if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
    window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 840, 245);
    const calls: string[] = [];
    const posts: Record<string, string>[] = [];
    const { revenueSummary, revenueWindow } = await import('../ga4/ecommerce-report');
    const summary = revenueSummary([{ day: '2026-10-12', purchases: 2, purchase_revenue: 123.5, channel_group: 'organic_shopping' }],
        revenueWindow(new Date('2026-10-13T14:00:00Z')));
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/ga4/ecommerce-revenue')) {
            calls.push(url);
            return Response.json({
                ...summary, available: true, canTrackPages: true,
                products: [{ name: 'Boots', units: 3, revenue: 123.50 }],
                pages: [{ pageKey: 'shop.test/boots', url: 'https://shop.test/boots', purchases: 2, revenue: 123.50 }],
            });
        }
        if (init?.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) });
        return Response.json({ enabled: false, items: [] });
    });
    await act(async () => root.render(tree(client())));
    const card = container.querySelector('.revenueSummary');
    assert.equal(card?.getAttribute('href'), '/workspace/client-1?source=seo-revenue');
    assert.ok(card?.textContent?.includes('$123.50'));
    assert.equal(container.querySelector('option[value="16"]')?.textContent, 'SEO Revenue');
    await act(async () => root.render(tree(client(), 'source=seo-revenue')));
    assert.deepEqual(calls, ['/api/clients/client-1/ga4/ecommerce-revenue?summary=1', '/api/clients/client-1/ga4/ecommerce-revenue']);
    assert.equal(container.querySelector('.deskNav [aria-current]')?.textContent, 'SEO Revenue');
    assert.equal(container.querySelector('.sectionSelect select')?.getAttribute('aria-label'), 'Workspace section');
    assert.equal(container.querySelector('.sectionSelect option[value="15"]')?.textContent, 'Leads');
    const report = container.querySelector('.seoRevenue')!;
    for (const text of ['Total SEO Revenue', '$61.75', 'Organic Search', 'Organic Shopping', 'AI Assistant',
        'Top Products Sold', 'Boots', 'Top Revenue-Driving Pages', 'https://shop.test/boots']) {
        assert.ok(report.textContent?.includes(text), text);
    }
    assert.doesNotMatch(report.textContent!, /Paid|Cross-network|Direct|Referral|Email|NaN|Infinity/);
    assert.equal(report.querySelectorAll('details table tbody tr').length, 28);
    assert.ok(report.querySelector('.recharts-bar-rectangle path'));
    await act(async () => Array.from(report.querySelectorAll('button')).find(b => b.textContent === '+ Track page')!.click());
    assert.equal(posts[0].url, '/api/search-reporting/tracked-pages?clientId=client-1');
    assert.equal(posts[0].body.action, 'add-url');
    assert.equal(posts[0].body.url, 'https://shop.test/boots');
    assert.ok(report.textContent?.includes('Tracked'));
});
