import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { OrganizationContext } from '../../components/providers/organization-provider.tsx';
import type { ClientProject, SiteCrawlRun, SiteInventoryPayload } from '../types.ts';

delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.document = dom.window.document;
globalThis.self = dom.window as unknown as typeof globalThis;
globalThis.Event = dom.window.Event as unknown as typeof Event;
globalThis.CustomEvent = dom.window.CustomEvent as unknown as typeof CustomEvent;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Element = dom.window.Element;
globalThis.Node = dom.window.Node;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.HTMLButtonElement = dom.window.HTMLButtonElement;
globalThis.HTMLSelectElement = dom.window.HTMLSelectElement;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const require = createRequire(import.meta.url);
// WorkspaceSections imports the campaign deck, which imports a stylesheet.
(require.extensions as Record<string, unknown>)['.css'] = () => undefined;
const { AppRouterContext } = require('next/dist/shared/lib/app-router-context.shared-runtime.js') as { AppRouterContext: React.Context<unknown> };
const router = { push: () => undefined, replace: () => undefined, refresh: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
const { WorkspaceSections } = require('../../components/approved/WorkspaceSections.tsx') as typeof import('../../components/approved/WorkspaceSections.tsx');

const client = {
    id: 'client-1',
    organizationId: 'org-1',
    clientName: 'Example Client',
    domain: 'example.com',
} as ClientProject;

function run(overrides: Partial<SiteCrawlRun> = {}): SiteCrawlRun {
    return {
        id: 'run-1',
        organizationId: 'org-1',
        clientId: 'client-1',
        seedUrl: 'https://example.com/',
        configuredHost: 'example.com',
        urlLimit: 200,
        status: 'completed',
        discoveredCount: 10,
        processedCount: 10,
        failedCount: 0,
        blockedCount: 0,
        excludedAssetCount: 0,
        capReached: false,
        assetExclusionCapReached: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        ...overrides,
    };
}

const categories = [
    { key: 'metadata_coverage', label: 'Metadata coverage', points: null, maxPoints: 15, eligibleUrls: 0, issueUnits: 0, deductions: [] },
] as unknown as SiteInventoryPayload['health']['categories'];

export function inventory(overrides: Partial<SiteInventoryPayload> = {}): SiteInventoryPayload {
    return {
        previousRuns: [],
        pages: [],
        health: { score: null, provisional: true, categories, limitations: [] },
        ...overrides,
    };
}

type Call = { url: string; method: string; body?: unknown };
let calls: Call[] = [];
let inventoryQueue: SiteInventoryPayload[] = [];
let startResponse: () => Response = () => Response.json({ run: run({ status: 'queued' }) });

function json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (url.startsWith('/api/site-inventory')) {
        const next = inventoryQueue.length > 1 ? inventoryQueue.shift()! : inventoryQueue[0];
        return json(next);
    }
    if (url === '/api/site-crawl/runs' && method === 'POST') return startResponse();
    if (url.includes('/process')) return json({});
    return json({}, 404);
}) as typeof fetch;

let root: Root | undefined;
let container: HTMLDivElement;

async function mount(initial: SiteInventoryPayload) {
    calls = [];
    inventoryQueue = [initial];
    container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root!.render(
            createElement(
                OrganizationContext.Provider,
                { value: { organization: { id: 'org-1' }, memberships: [] } as never },
                createElement(
                    AppRouterContext.Provider,
                    { value: router },
                  createElement(
                    WorkspaceSections,
                    {
                        view: 2,
                        client,
                        record: null,
                        visit: () => undefined,
                        tasks: [],
                        days: 28,
                    },
                    null,
                  ),
                ),
            ),
        );
    });
    await settle();
}

async function settle() {
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
}

async function unmount() {
    if (root) await act(async () => root!.unmount());
    root = undefined;
    container?.remove();
}

function button(text: string) {
    return [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
}

test('audit with no crawl says so instead of showing a provisional score', async () => {
    await mount(inventory());
    const text = container.textContent ?? '';
    assert.match(text, /No crawl has run yet/);
    assert.doesNotMatch(text, /Provisional score/);
    assert.equal(container.querySelector('.gauge'), null);
    assert.doesNotMatch(text, /Crawl overview/);
    await unmount();
});

test('audit keeps Provisional score only for a completed crawl with gaps', async () => {
    await mount(inventory({
        latestCompletedRun: run(),
        previousRuns: [run()],
        health: { score: 82, provisional: true, categories, limitations: [] },
    }));
    const text = container.textContent ?? '';
    assert.match(text, /Provisional score/);
    assert.doesNotMatch(text, /No crawl has run yet/);
    assert.ok(container.querySelector('.gauge'));
    await unmount();
});

test('audit shows Latest retained crawl for a complete completed crawl', async () => {
    await mount(inventory({
        latestCompletedRun: run(),
        previousRuns: [run()],
        health: { score: 91, provisional: false, categories, limitations: [] },
    }));
    assert.match(container.textContent ?? '', /Latest retained crawl/);
    await unmount();
});
