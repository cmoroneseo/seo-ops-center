import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React, { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { BLUU_PILOT_CLIENT_ID } from './feature-flag';
import { computeCatchupOpeningBalance } from './balance-math';

const client = { id: BLUU_PILOT_CLIENT_ID, organizationId: 'org', clientName: 'Pilot', seoHours: 1,
    status: 'Active', launchDate: '2025-01-01', blogsDuePerMonth: 0 };
const url = `/api/clients/${client.id}/catchup`;
const preview = {
    changeLogId: 'saved-change',
    ...computeCatchupOpeningBalance({
        effectiveDate: '2025-07-10', prevHours: 1, newHours: 3, currentMonthPT: '2025-09', timeLogs: [],
    }),
};
const empty = { eligible: true, balances: [], adjustmentsByBalanceId: {}, preview };
const balance = {
    ...preview, id: 'open', status: 'catching_up', adjustmentTotalHours: -0.25,
    recoveredOverageHours: 1, remainingHours: 4.17,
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
    const { CatchupBalancePanel } = await import('@/components/workspace/CatchupBalancePanel');
    const root = createRoot(document.body);
    t.after(async () => {
        await act(async () => root.unmount());
        window.close();
    });
    const calls: { path: string; body?: unknown }[] = [];
    let ledger: unknown = empty;
    t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
        calls.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined });
        if (!init.body) return Response.json(ledger);
        return Response.json(path.endsWith('/amend') ? { changeLogId: preview.changeLogId } : { balanceId: balance.id });
    });
    async function render(role: string, child = createElement(CatchupBalancePanel, { client })) {
        const value = { organization: { id: 'org' }, memberships: [{ organizationId: 'org', role }] };
        await act(async () => root.render(createElement(OrganizationContext.Provider, { value }, child)));
    }
    async function fill(selector: string, value: string) {
        const input = document.querySelector(selector);
        assert.ok(input);
        await act(async () => {
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }
    const click = async (selector: string) => {
        const button = document.querySelector<HTMLElement>(selector);
        assert.ok(button);
        await act(async () => button.click());
    };
    return { render, calls, fill, click, setLedger: (next: unknown) => { ledger = next; }, CatchupBalancePanel };
}

test('disabled clients and viewers never fetch a balance, and members cannot approve one', async t => {
    const { render, calls } = await setup(t);
    process.env.NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS = 'other';
    await render('owner');
    process.env.NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS = client.id;
    await render('viewer');
    assert.equal(document.body.textContent, '');
    assert.equal(calls.length, 0);
    await render('member');
    assert.equal(calls[0].path, url);
    assert.match(document.body.textContent!, /5.42h proposed opening balance/);
    assert.match(document.body.textContent!, /prorated/);
    assert.equal(document.querySelector('form'), null);
});

test('the saved change prompt cannot approve a different change, even as owner', async t => {
    const { render, calls, CatchupBalancePanel } = await setup(t);
    const prompt = { changeLogId: 'other', effectiveDate: preview.periodStart, onCreated: assert.fail };
    await render('owner', createElement(CatchupBalancePanel, { client, prompt }));
    assert.match(document.body.textContent!, /No preview is available/);
    assert.equal(document.querySelector('form'), null);
    assert.equal(calls.length, 1);
});

test('owner reviews a saved increase before approving its exact preview with an optional credit', async t => {
    const { render, calls, click, fill } = await setup(t);
    const { EditClientPanel } = await import('@/components/workspace/EditClientPanel');
    const saved = t.mock.fn();
    const close = t.mock.fn();
    await render('owner', createElement(EditClientPanel, { client, onSaved: saved, onClose: close }));
    await fill('input[type=number]', '3');
    await fill('input[type=date][max]', preview.periodStart);
    const save = [...document.querySelectorAll('button')].find(b => b.textContent === 'Save Changes');
    assert.ok(save);
    await act(async () => save.click());
    assert.deepEqual(calls.map(call => call.path), [`/api/clients/${client.id}/amend`, url]);
    assert.match(document.body.textContent!, /Create catch-up balance/);
    assert.equal(close.mock.callCount(), 0);
    await click('input[type=checkbox]');
    await fill('input[type=number]', '-0.25');
    await fill('input[type=month]', '2025-08');
    assert.ok(document.querySelector('button[type=submit]:disabled'));
    await fill('textarea', ' Basecamp credit ');
    await click('button[type=submit]');
    assert.deepEqual(calls[2], { path: url, body: {
        changeLogId: preview.changeLogId, periodStart: preview.periodStart, periodEnd: preview.periodEnd,
        openingHours: 5.42, initialAdjustment: { hoursDelta: -0.25, adjustmentMonth: '2025-08', reason: 'Basecamp credit' },
    } });
    assert.equal(saved.mock.calls[0].arguments[0].seoHours, 3);
    assert.equal(close.mock.callCount(), 1);
});

test('staff can adjust an open balance and see the refreshed history, closed balances are read-only', async t => {
    const { render, calls, click, fill, setLedger } = await setup(t);
    const ledger = { ...empty, preview: null, balances: [balance] };
    setLedger(ledger);
    await render('member');
    assert.match(document.body.textContent!, /Remaining4.17h/);
    await fill('input[type=number]', '0.5');
    await fill('textarea', 'Correction');
    const adjustment = { hoursDelta: 0.5, reason: 'Correction', adjustmentMonth: null };
    setLedger({ ...ledger, balances: [{ ...balance, status: 'closed', remainingHours: 4.67 }],
        adjustmentsByBalanceId: { open: [{ ...adjustment, id: '1', createdAt: '2025-10-01T12:00:00Z' }] } });
    await click('button[type=submit]');
    assert.deepEqual(calls[1], { path: `${url}/open/adjustments`, body: adjustment });
    assert.match(document.body.textContent!, /Remaining4.67h/);
    assert.match(document.body.textContent!, /\+0.5h · Correction/);
    assert.equal(document.querySelector('form'), null);
});
