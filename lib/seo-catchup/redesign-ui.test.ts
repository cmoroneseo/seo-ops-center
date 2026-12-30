import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React, { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { BLUU_PILOT_CLIENT_ID } from './feature-flag';

const client = { id: BLUU_PILOT_CLIENT_ID, organizationId: 'org' };
const url = `/api/clients/${client.id}/catchup`;
const balance = {
    id: 'open', changeLogId: 'change', periodStart: '2026-07-10', periodEnd: '2026-11-30',
    openingHours: 12.49, status: 'catching_up', breakdown: [
        { month: '2026-07', promisedHours: 2.42, loggedHours: 0, shortfallHours: 2.42, prorated: true },
        { month: '2026-08', promisedHours: 3, loggedHours: 0.75, shortfallHours: 2.25, prorated: false },
        { month: '2026-09', promisedHours: 3, loggedHours: 0, shortfallHours: 3, prorated: false },
        { month: '2026-10', promisedHours: 3, loggedHours: 0, shortfallHours: 3, prorated: false },
        { month: '2026-11', promisedHours: 3, loggedHours: 1.18, shortfallHours: 1.82, prorated: false },
    ],
    adjustmentTotalHours: -0.25, recoveredOverageHours: 0, remainingHours: 12.24,
    statusLabel: 'Catching up', progress: 0, plan: [], targetMonth: null,
};
const ledger = {
    eligible: true, preview: null, balances: [balance],
    adjustmentsByBalanceId: { open: [{ id: 'adj', hoursDelta: -0.25, reason: 'Basecamp only', adjustmentMonth: '2026-08', createdAt: '2026-12-01T12:00:00Z' }] },
    scopeChanges: [{
        id: 'change', clientId: client.id, dateOfChange: '2026-12-30T00:04:00Z',
        prevSeoHours: 1, newSeoHours: 3, effectiveDate: '2026-07-10',
        approvalUrl: 'https://example.com/approval', status: 'applied',
    }],
};

async function setup(t: TestContext) {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost' });
    const { window } = dom;
    Object.assign(globalThis, {
        React, window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event,
        HTMLInputElement: window.HTMLInputElement, Element: window.Element, Node: window.Node,
        NodeFilter: window.NodeFilter, MutationObserver: window.MutationObserver, CustomEvent: window.CustomEvent,
        getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
    });
    process.env.NEXT_PUBLIC_SEO_CATCHUP_ENABLED = 'true';
    process.env.NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS = client.id;
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'your_supabase';
    const { createRoot } = await import('react-dom/client');
    const { OrganizationContext } = await import('@/components/providers/organization-provider');
    const { CatchupWorkspace } = await import('@/components/approved/CatchupWorkspace');
    const root = createRoot(document.body);
    t.after(async () => {
        await act(async () => root.unmount());
        window.close();
    });
    const calls: { path: string; body?: unknown }[] = [];
    t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit = {}) => {
        calls.push({ path: String(path), body: init.body ? JSON.parse(String(init.body)) : undefined });
        if (String(path).includes('/change-log')) return Response.json({});
        return Response.json(ledger);
    });
    async function render(role: string) {
        const value = { organization: { id: 'org' }, memberships: [{ organizationId: 'org', role }] };
        await act(async () => root.render(createElement(OrganizationContext.Provider, { value }, createElement(CatchupWorkspace, { client }))));
        await act(async () => { await Promise.resolve(); });
    }
    return { render, calls };
}

test('the redesigned overview shows the Bluu remaining balance, breakdown, history and Correct date', async t => {
    const { render } = await setup(t);
    await render('owner');
    assert.match(document.body.textContent!, /SEO catch-up balance/);
    assert.match(document.body.textContent!, /Remaining/);
    assert.match(document.body.textContent!, /12.24h/);
    assert.match(document.body.textContent!, /2026-07 \(prorated\)/);
    assert.match(document.body.textContent!, /Add adjustment/);
    assert.match(document.body.textContent!, /Set plan/);
    assert.match(document.body.textContent!, /Catching up/);
    assert.match(document.body.textContent!, /Scope change history/);
    assert.match(document.body.textContent!, /This open month stays provisional until then/);
    assert.match(document.body.textContent!, /Correct date/);
    assert.match(document.body.textContent!, /Approval link/);
});

test('viewers see the redesigned catch-up panel without write controls', async t => {
    const { render, calls } = await setup(t);
    await render('viewer');
    assert.match(document.body.textContent!, /12.24h/);
    assert.equal(document.body.textContent!.includes('Add adjustment'), false);
    assert.equal(document.body.textContent!.includes('Correct date'), false);
    assert.equal(calls.some(call => call.path === url), true);
});
