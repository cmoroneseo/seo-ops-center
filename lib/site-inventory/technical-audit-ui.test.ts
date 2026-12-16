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

async function click(target: HTMLButtonElement | undefined) {
    assert.ok(target, 'button exists');
    await act(async () => {
        target!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    });
    await settle();
}

const startCalls = () => calls.filter((c) => c.url === '/api/site-crawl/runs' && c.method === 'POST');

test('Run crawl on the empty audit starts the existing crawl with the 200-page default', async () => {
    await mount(inventory());
    const runButton = button('Run crawl');
    assert.ok(runButton, 'Run crawl button');
    assert.equal(runButton!.disabled, false);
    inventoryQueue = [inventory({ activeRun: run({ status: 'queued', processedCount: 0 }), previousRuns: [run({ status: 'queued' })] })];
    await click(runButton);
    assert.equal(startCalls().length, 1);
    assert.deepEqual(startCalls()[0].body, { clientId: 'client-1', urlLimit: 200 });
    assert.match(container.textContent ?? '', /Crawling… 0 pages checked/);
    assert.equal(button('Run crawl'), undefined, 'no second start while a crawl is active');
    await unmount();
});

test('a running first crawl shows progress and refreshes the audit when it finishes', async () => {
    const running = run({ status: 'running', processedCount: 12, discoveredCount: 30 });
    await mount(inventory({ activeRun: running, previousRuns: [running] }));
    assert.match(container.textContent ?? '', /Crawling… 12 pages checked/);
    assert.doesNotMatch(container.textContent ?? '', /Provisional score/);
    assert.equal(button('Run crawl'), undefined);
    const readsBefore = calls.filter((c) => c.url.startsWith('/api/site-inventory')).length;
    inventoryQueue = [inventory({
        latestCompletedRun: run(),
        previousRuns: [run()],
        health: { score: 88, provisional: false, categories, limitations: [] },
    })];
    await act(async () => { await new Promise((r) => setTimeout(r, 4_300)); });
    await settle();
    assert.ok(calls.filter((c) => c.url.startsWith('/api/site-inventory')).length > readsBefore, 'polled while running');
    const text = container.textContent ?? '';
    assert.match(text, /Latest retained crawl/);
    assert.doesNotMatch(text, /Crawling…/);
    assert.ok(container.querySelector('.gauge'));
    const again = button('Run crawl again');
    assert.ok(again, 'Run crawl again after results');
    assert.equal(again!.disabled, false);
    await unmount();
});

test('a re-crawl in progress keeps the last results and disables the button', async () => {
    const running = run({ id: 'run-2', status: 'running', processedCount: 5 });
    await mount(inventory({
        activeRun: running,
        latestCompletedRun: run(),
        previousRuns: [running, run()],
        health: { score: 88, provisional: false, categories, limitations: [] },
    }));
    assert.match(container.textContent ?? '', /Crawling… 5 pages checked/);
    assert.ok(container.querySelector('.gauge'));
    assert.equal(button('Run crawl again')?.disabled, true);
    await unmount();
});

test('a failed first crawl explains the robots.txt problem and offers Run crawl', async () => {
    const failed = run({ status: 'failed', errorSummary: 'Unable to verify robots.txt safely' });
    await mount(inventory({ previousRuns: [failed] }));
    const text = container.textContent ?? '';
    const alert = container.querySelector('[role="alert"]');
    assert.match(text, /The last crawl didn't finish/);
    assert.match(alert?.textContent ?? '', /couldn't read the website's robots\.txt file/);
    assert.doesNotMatch(alert?.textContent ?? '', /Unable to verify robots\.txt safely/);
    const details = container.querySelector('details');
    assert.ok(details);
    assert.equal((details as HTMLDetailsElement).open, false);
    assert.match(details.textContent ?? '', /Unable to verify robots\.txt safely/);
    assert.doesNotMatch(text, /Provisional score/);
    assert.ok(button('Run crawl'));
    await unmount();
});

test('a technical crawl error stays in a collapsed detail', async () => {
    const failed = run({ status: 'failed', errorSummary: 'Host did not resolve exclusively to public addresses' });
    await mount(inventory({ previousRuns: [failed] }));
    const alert = container.querySelector('[role="alert"]');
    assert.match(alert?.textContent ?? '', /website address could not be confirmed/);
    assert.doesNotMatch(alert?.textContent ?? '', /public addresses/);
    const details = container.querySelector('details');
    assert.equal((details as HTMLDetailsElement).open, false);
    assert.match(details?.textContent ?? '', /Host did not resolve exclusively to public addresses/);
    await unmount();
});

test('a failed re-crawl shows the failure above the last finished results', async () => {
    const failed = run({ id: 'run-2', status: 'failed', errorSummary: 'Unable to verify robots.txt safely' });
    await mount(inventory({
        latestCompletedRun: run(),
        previousRuns: [failed, run()],
        health: { score: 88, provisional: false, categories, limitations: [] },
    }));
    const alert = container.querySelector('[role="alert"]');
    assert.match(alert?.textContent ?? '', /couldn't read the website's robots\.txt file/);
    assert.match(alert?.textContent ?? '', /The results below are from the last finished crawl/);
    assert.doesNotMatch(alert?.textContent ?? '', /Unable to verify robots\.txt safely/);
    assert.match(container.querySelector('details')?.textContent ?? '', /Unable to verify robots\.txt safely/);
    assert.ok(container.querySelector('.gauge'));
    await unmount();
});

test('a refused start shows the plain error from the server', async () => {
    await mount(inventory());
    startResponse = () => json({ error: 'Add a client website or select a primary GSC property before starting a crawl' }, 400);
    await click(button('Run crawl'));
    assert.match(container.textContent ?? '', /Add a client website or select a primary GSC property before starting a crawl/);
    assert.equal(button('Run crawl')?.disabled, false);
    startResponse = () => json({ run: run({ status: 'queued' }) });
    await unmount();
});
