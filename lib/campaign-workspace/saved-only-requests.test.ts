import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { historyChunks } from '@/lib/search-dashboard/model';
import { ptToday } from '@/lib/sync/months';
import { NO_SAVED_DATA, NOTHING_REQUESTED } from './freshness';

type Recorded = { url: string; method: string };

// Supabase is configured in CI (NEXT_PUBLIC_SUPABASE_URL is set) and absent in
// a bare checkout. Business Profile and approval counts are saved-data GET reads
// through PostgREST; those are allowed in either environment.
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

const HISTORY = '/api/integrations/google/gsc/history?';
const STATUS = '/api/integrations/status?';

// A request the redesign may make from Overview/Results: a GET that is either a
// Supabase saved-data read, the integration status read (a database read that
// never syncs), or a history read carrying savedOnly=1.
function isSavedDataRequest(r: Recorded, origin: string | null): boolean {
    if (r.method !== 'GET') return false;
    if (isSupabaseRead(r, origin)) return true;
    if (r.url.startsWith(STATUS)) return true;
    if (r.url.startsWith(HISTORY)) return new URLSearchParams(r.url.slice(HISTORY.length)).get('savedOnly') === '1';
    return false;
}

test('owner Overview and Results make only saved-data requests; Classic requests are unchanged', async t => {
    const dom = new JSDOM('<body><div id="app"></div></body>', { url: 'http://localhost' });
    const previousFlag = process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE;
    const globalKeys = [
        'React', 'window', 'document', 'self', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch', 'BroadcastChannel',
    ] as const;
    const previousGlobals = new Map(globalKeys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    const origin = supabaseOrigin();
    const requests: Recorded[] = [];
    const mounted: { root?: { render(node: unknown): void; unmount(): void } } = {};

    // Registered before anything can throw, so a failed assertion still restores
    // globals, closes jsdom and stops Supabase background work. Otherwise
    // node --test can finish the test and never exit.
    t.after(async () => {
        try {
            const root = mounted.root;
            if (root) act(() => root.unmount());
        } finally {
            if (origin) {
                const { createClient } = await import('../supabase/client');
                const supabase = createClient();
                if (supabase) {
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
    // Supabase auth opens a BroadcastChannel when a window exists. Its MessagePort
    // is a ref'd handle that keeps node --test alive, so hide it for this test.
    delete (globalThis as Record<string, unknown>).BroadcastChannel;
    Object.assign(globalThis, {
        React, window: dom.window, document: dom.window.document, self: dom.window,
        HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = input instanceof Request ? input.url : String(input);
            const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
            requests.push({ url, method });
            if (isSupabaseRead({ url, method }, origin)) return Response.json([]);
            if (url.startsWith(STATUS)) {
                return Response.json({ integrations: [{ service: 'gsc', syncStatus: 'active', selectedProperty: 'sc-domain:example.test' }] });
            }
            if (url.startsWith(HISTORY)) {
                const params = new URLSearchParams(url.slice(HISTORY.length));
                const saved = params.get('savedOnly') === '1'
                    ? { savedOnly: true, lastSyncedAt: null, latestDataDate: null, empty: true }
                    : {};
                return Response.json({
                    connectionHealth: 'connected', property: 'sc-domain:example.test',
                    start: params.get('start'), end: params.get('end'), grain: params.get('grain'),
                    days: [], missingDates: [], rows: [], nextOffset: null, coverageNote: '', ...saved,
                });
            }
            return Response.json({ error: 'unexpected' }, { status: 404 });
        },
    });
    const { createRoot } = createRequire(import.meta.url)('react-dom/client');
    const { CampaignWorkspace } = await import('../../components/campaign-workspace/CampaignWorkspace');
    const root = createRoot(document.getElementById('app'));
    mounted.root = root;
    const props = (view: 'overview' | 'results', measureOnDemand: boolean | undefined, clientId: string) => ({
        clientName: 'Fixture Client', view, onView() {}, organizationId: 'org-1', clientId,
        initiatives: [], scope: { month: '2026-12', loggedHours: null, cells: null },
        monthlyBoard: createElement('p', null, 'Monthly board'), measureOnDemand,
    });
    const history = () => requests.filter(r => r.url.startsWith(HISTORY));
    const sitewideClicks = () => document.querySelector('[data-region="sitewide"]')?.getAttribute('data-clicks') ?? null;

    // Owner redesign: Overview, then Results.
    await act(async () => root.render(createElement(CampaignWorkspace, props('overview', true, 'client-a'))));
    assert.ok(history().length >= 4, 'Overview read saved Search Console history');
    assert.deepEqual(requests.filter(r => !isSavedDataRequest(r, origin)), [], 'Overview made only saved-data requests');
    assert.ok(document.body.textContent!.includes(NO_SAVED_DATA), 'Overview shows the no-saved-data notice');
    assert.equal(sitewideClicks(), null, 'empty saved data is not shown as zero');
    await act(async () => root.render(createElement(CampaignWorkspace, props('results', true, 'client-a'))));
    assert.ok(document.body.textContent!.includes(NO_SAVED_DATA), 'Results shows the no-saved-data notice');
    assert.equal(sitewideClicks(), null);
    // A second client in the redesign opens straight on Results.
    await act(async () => root.render(createElement(CampaignWorkspace, props('results', true, 'client-c'))));
    assert.ok(history().some(r => r.url.includes('clientId=client-c')), 'Results read saved history for a fresh client');

    assert.deepEqual(requests.filter(r => !isSavedDataRequest(r, origin)), [], 'every redesign request is a saved-data read');
    assert.ok(requests.every(r => r.method === 'GET'), 'no POST or other write');
    assert.ok(history().every(r => r.url.includes('savedOnly=1')), 'every history request carries savedOnly=1');

    // Classic (measureOnDemand unset): the exact requests it made before.
    requests.length = 0;
    await act(async () => root.render(createElement(CampaignWorkspace, props('overview', undefined, 'client-b'))));
    const today = ptToday(new Date());
    const expectedHistory = historyChunks(today).flatMap(span => (['property', 'page'] as const).map(grain =>
        HISTORY + new URLSearchParams({ clientId: 'client-b', start: span.start, end: span.end, grain, offset: '0' }).toString()));
    const classic = requests.filter(r => !isSupabaseRead(r, origin));
    assert.deepEqual(
        classic.map(r => r.url).sort(),
        [STATUS + 'clientId=client-b&orgId=org-1', ...expectedHistory].sort(),
        'Classic requests are byte for byte unchanged',
    );
    assert.ok(classic.every(r => r.method === 'GET'));
    assert.equal(document.body.textContent!.includes(NOTHING_REQUESTED), false, 'Classic shows no saved-only note');
});
