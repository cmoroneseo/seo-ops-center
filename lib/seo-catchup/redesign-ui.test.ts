import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React, { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { BLUU_PILOT_CLIENT_ID } from './feature-flag';

const client = { id: BLUU_PILOT_CLIENT_ID, organizationId: 'org' };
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

test('viewers never see or fetch catch-up details in the redesigned workspace or workspace list', async t => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/workspace' });
    const { window } = dom;
    Object.assign(globalThis, {
        React, self: window, window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event,
        HTMLInputElement: window.HTMLInputElement, Element: window.Element, Node: window.Node,
        NodeFilter: window.NodeFilter, MutationObserver: window.MutationObserver, CustomEvent: window.CustomEvent,
        localStorage: window.localStorage, sessionStorage: window.sessionStorage,
        getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
    });
    process.env.NEXT_PUBLIC_SEO_CATCHUP_ENABLED = 'true';
    process.env.NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS = client.id;
    const { createRoot } = await import('react-dom/client');
    const { OrganizationContext } = await import('@/components/providers/organization-provider');
    const { CatchupWorkspace } = await import('@/components/approved/CatchupWorkspace');
    const { CatchupStatusBadge, resetCatchupStatusCacheForTests } = await import('@/components/approved/CatchupStatusBadge');
    const { CatchupHoursStatus } = await import('@/components/approved/CatchupHoursStatus');
    const { Clients } = await import('@/components/approved/Clients');
    resetCatchupStatusCacheForTests();
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (path: string) => {
        calls.push(String(path));
        if (String(path).includes('/catchup')) return Response.json({
            ...ledger,
            clients: { [client.id]: { status: 'catching_up', statusLabel: 'Catching up', remainingHours: 12.24, progress: 0, loggedHours: 5, normalHours: 3, budgetHours: 6.06, allowanceHours: 3.06, withinAllowance: true } },
        });
        return Response.json({ connected: false, clients: {} });
    });
    const root = createRoot(document.body);
    t.after(async () => {
        await act(async () => root.unmount());
        window.close();
    });
    const value = { organization: { id: 'org' }, memberships: [{ organizationId: 'org', role: 'viewer' }] };
    await act(async () => root.render(createElement(OrganizationContext.Provider, { value },
        createElement('div', null,
            createElement(CatchupStatusBadge, { clientId: client.id }),
            createElement(CatchupHoursStatus, { clientId: client.id, variant: 'card' }),
            createElement(CatchupWorkspace, { client }),
            createElement(Clients, {
                stats: [{ clientId: client.id, i: 0, name: 'Bluu', value: 10, a: [1, 2], change: 1 }],
                organizationId: 'org', days: 28, storageKey: 'org:user',
                Logo: () => null, Delta: () => null, Spark: () => null, fmt: (n: number) => String(n),
                go: () => {}, changeDays: () => {},
            }),
        ),
    )));
    await act(async () => { await Promise.resolve(); });
    const text = document.body.textContent ?? '';
    for (const phrase of [
        'SEO catch-up balance', 'Scope change history', 'Set plan', 'Close balance',
        'Catching up', 'Behind pace', 'Back on track', 'Within catch-up allowance',
        'catch-up allowance', 'Monthly hours', 'Correct date', 'Add adjustment', '12.24h',
    ]) assert.equal(text.includes(phrase), false, phrase);
    assert.equal(calls.some(path => path.includes('/catchup')), false);
    assert.equal(document.querySelector('.catchupScope, .catchupBadge, .catchupHours, .catchupHoursInline'), null);
});
