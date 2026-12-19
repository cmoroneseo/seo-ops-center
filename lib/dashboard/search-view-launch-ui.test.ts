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

function tree(current: ClientProject) {
    const router = {
        push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {},
    } as unknown as AppRouterInstance;
    return createElement(AppRouterContext.Provider, { value: router },
        createElement(PathnameContext.Provider, { value: '/workspace/' + current.id },
            createElement(SearchParamsContext.Provider, { value: new URLSearchParams() },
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
