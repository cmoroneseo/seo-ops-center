import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';

// Opening Monthly Work in the owner redesign must stay a saved-data read.
// The Search Console history handler can queue a sync for the selected
// property, so the redesign must not call it from Work. Classic keeps its
// existing request on every view.
test('owner Monthly Work makes no Search Console, provider or sync request; Classic is unchanged', async t => {
    const dom = new JSDOM('<body><div id="app"></div></body>', { url: 'http://localhost' });
    const previousFlag = process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE;
    const previousFetch = globalThis.fetch;
    process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE = 'true';
    const requests: { url: string; method: string }[] = [];
    Object.assign(globalThis, {
        React, window: dom.window, document: dom.window.document, self: dom.window,
        HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
            requests.push({ url: String(input), method: init?.method ?? 'GET' });
            return Response.json({ integrations: [] });
        },
    });
    const { createRoot } = createRequire(import.meta.url)('react-dom/client');
    const { CampaignWorkspace } = await import('../../components/campaign-workspace/CampaignWorkspace');
    const root = createRoot(document.getElementById('app'));
    t.after(() => {
        act(() => root.unmount());
        dom.window.close();
        globalThis.fetch = previousFetch;
        if (previousFlag === undefined) delete process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE;
        else process.env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE = previousFlag;
    });
    const props = (view: 'work' | 'roadmap' | 'overview', measureOnDemand?: boolean, clientId = 'client-a') => ({
        clientName: 'Fixture Client', view, onView() {}, organizationId: 'org-1', clientId,
        initiatives: [], scope: { month: '2026-12', loggedHours: null, cells: null },
        monthlyBoard: createElement('p', null, 'Monthly board'), measureOnDemand,
    });
    const searchConsole = () => requests.filter(r => /\/gsc\/|\/api\/integrations\//.test(r.url));

    await act(async () => root.render(createElement(CampaignWorkspace, props('work', true))));
    assert.match(document.body.textContent!, /Monthly board/);
    await act(async () => root.render(createElement(CampaignWorkspace, props('roadmap', true))));
    await act(async () => root.render(createElement(CampaignWorkspace, props('work', true))));
    assert.deepEqual(requests, [], 'Work and Roadmap must not read history, status or providers');

    // Results views still read saved measurement once per client when opened.
    await act(async () => root.render(createElement(CampaignWorkspace, props('overview', true))));
    assert.ok(searchConsole().some(r => r.url.startsWith('/api/integrations/status?')));
    const afterOverview = requests.length;
    await act(async () => root.render(createElement(CampaignWorkspace, props('work', true))));
    await act(async () => root.render(createElement(CampaignWorkspace, props('overview', true))));
    assert.equal(requests.length, afterOverview, 'returning to Overview reuses the loaded measurement');
    assert.ok(requests.every(r => r.method === 'GET'), 'no POST sync request');

    // Classic (flag unset) keeps its existing load on Work.
    requests.length = 0;
    await act(async () => root.render(createElement(CampaignWorkspace, props('work', undefined, 'client-b'))));
    assert.ok(searchConsole().some(r => r.url.includes('clientId=client-b')));
});
