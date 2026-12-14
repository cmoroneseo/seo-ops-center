import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';

type Recorded = { url: string; method: string };

// Supabase is configured in CI (NEXT_PUBLIC_SUPABASE_URL is set) and absent in
// a bare local checkout. A saved-data read of tasks through PostgREST is
// allowed in either case; what Work must never do is touch Search Console,
// integration status, a provider or a sync. Classifying requests instead of
// asserting "no requests at all" keeps the test meaning the same in both
// environments.
function supabaseOrigin(): string | null {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!raw) return null;
    try { return new URL(raw).origin; } catch { return null; }
}

function isSupabaseRead(r: Recorded, origin: string | null): boolean {
    if (!origin || r.method !== 'GET') return false;
    try {
        const url = new URL(r.url);
        return url.origin === origin && url.pathname.startsWith('/rest/v1/');
    } catch {
        return false;
    }
}

function isForbiddenOnWork(r: Recorded, origin: string | null): boolean {
    if (/\/api\/integrations\/|\/gsc\//.test(r.url)) return true;
    if (r.method !== 'GET') return true;
    // Anything that is not a GET PostgREST read on the configured Supabase
    // host (another host, Supabase auth/storage/functions, or an app route).
    return !isSupabaseRead(r, origin);
}

// Opening Monthly Work in the owner redesign must stay a saved-data read.
// The Search Console history handler can queue a sync for the selected
// property, so the redesign must not call it from Work. Classic keeps its
// existing request on every view.
test('owner Monthly Work makes no Search Console, provider or sync request; Classic is unchanged', async t => {
    const dom = new JSDOM('<body><div id="app"></div></body>', { url: 'http://localhost' });
    const previousFlag = process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE;
    const globalKeys = [
        'React', 'window', 'document', 'self', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch', 'BroadcastChannel',
    ] as const;
    const previousGlobals = new Map(globalKeys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    const origin = supabaseOrigin();
    const requests: Recorded[] = [];
    const mounted: { root?: { render(node: unknown): void; unmount(): void } } = {};

    // Registered before anything that can throw, so a failed assertion still
    // restores globals, closes jsdom and stops Supabase background work —
    // otherwise node --test can be left with nothing to do but never exit.
    t.after(async () => {
        try {
            const root = mounted.root;
            if (root) act(() => root.unmount());
        } finally {
            if (origin) {
                const { createClient } = await import('../supabase/client');
                const supabase = createClient();
                if (supabase) {
                    // Belt and braces: if a channel was opened anyway, its
                    // MessagePort is a ref'd handle that keeps the process alive.
                    (supabase.auth as unknown as { broadcastChannel?: BroadcastChannel | null })
                        .broadcastChannel?.close();
                    await supabase.auth.stopAutoRefresh();
                    await supabase.removeAllChannels();
                }
            }
            dom.window.close();
            for (const [key, descriptor] of previousGlobals) {
                if (descriptor) Object.defineProperty(globalThis, key, descriptor);
                else delete (globalThis as Record<string, unknown>)[key];
            }
            if (previousFlag === undefined) delete process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE;
            else process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE = previousFlag;
        }
    });

    process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE = 'true';
    // With a window present, Supabase auth opens a BroadcastChannel for
    // cross-tab session sync. In Node that channel holds a ref'd MessagePort,
    // so node --test would finish the test and then never exit (the CI hang).
    // Hide it for the test; the global is restored in t.after.
    delete (globalThis as Record<string, unknown>).BroadcastChannel;
    Object.assign(globalThis, {
        React, window: dom.window, document: dom.window.document, self: dom.window,
        HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = input instanceof Request ? input.url : String(input);
            const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
            requests.push({ url, method });
            // PostgREST reads expect an array; app routes get the integrations shape.
            return isSupabaseRead({ url, method }, origin) ? Response.json([]) : Response.json({ integrations: [] });
        },
    });
    const { createRoot } = createRequire(import.meta.url)('react-dom/client');
    const { CampaignWorkspace } = await import('../../components/campaign-workspace/CampaignWorkspace');
    const root = createRoot(document.getElementById('app'));
    mounted.root = root;
    const props = (view: 'work' | 'roadmap' | 'overview', measureOnDemand?: boolean, clientId = 'client-a') => ({
        clientName: 'Fixture Client', view, onView() {}, organizationId: 'org-1', clientId,
        initiatives: [], scope: { month: '2026-12', loggedHours: null, cells: null },
        monthlyBoard: createElement('p', null, 'Monthly board'), measureOnDemand,
    });
    const searchConsole = () => requests.filter(r => /\/gsc\/|\/api\/integrations\//.test(r.url));
    // Measurement = every request that is not a permitted Supabase saved-data read.
    const measurement = () => requests.filter(r => !isSupabaseRead(r, origin));

    await act(async () => root.render(createElement(CampaignWorkspace, props('work', true))));
    assert.match(document.body.textContent!, /Monthly board/);
    await act(async () => root.render(createElement(CampaignWorkspace, props('roadmap', true))));
    await act(async () => root.render(createElement(CampaignWorkspace, props('work', true))));
    assert.deepEqual(
        requests.filter(r => isForbiddenOnWork(r, origin)), [],
        'Work and Roadmap must not read history, status or providers',
    );
    assert.deepEqual(searchConsole(), [], 'no Search Console or integration request from Work/Roadmap');
    assert.ok(requests.every(r => r.method === 'GET'), 'no non-GET request from Work/Roadmap');

    // Results views still read saved measurement once per client when opened.
    await act(async () => root.render(createElement(CampaignWorkspace, props('overview', true))));
    assert.ok(searchConsole().some(r => r.url.startsWith('/api/integrations/status?')));
    const afterOverview = measurement().length;
    await act(async () => root.render(createElement(CampaignWorkspace, props('work', true))));
    await act(async () => root.render(createElement(CampaignWorkspace, props('overview', true))));
    assert.equal(measurement().length, afterOverview, 'returning to Overview reuses the loaded measurement');
    assert.ok(requests.every(r => r.method === 'GET'), 'no POST sync request');

    // Classic (flag unset) keeps its existing load on Work.
    requests.length = 0;
    await act(async () => root.render(createElement(CampaignWorkspace, props('work', undefined, 'client-b'))));
    assert.ok(searchConsole().some(r => r.url.includes('clientId=client-b')));
});
