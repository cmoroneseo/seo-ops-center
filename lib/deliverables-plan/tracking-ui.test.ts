import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { JSDOM } from 'jsdom';
import React, { act, createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { Delivery } from '../../components/approved/Delivery';
import { WorkspaceDeliverablesTab } from '../../components/deliverables/ClientDeliverablesTab';
import { DeliverablesPlanTracker } from '../../components/deliverables/DeliverablesPlanTracker';
import { LinkedPiecePrompt, pieceForCompletion } from '../../components/deliverables/LinkedPiecePrompt';
import { ShippingForm } from '../../components/deliverables/ShippingForm';
import { OrganizationContext } from '../../components/providers/organization-provider';
import { rowToClientProject } from '../supabase/clients';
import { ensureDeliverablesPlanPieces } from './tracking-db';
import type { DeliverablePlanLine } from './types';

Object.assign(globalThis, { React });
const noop = () => {};
const lines: DeliverablePlanLine[] = [
    { id: 'a', label: 'SEO Articles', type: 'articles', quantity: 2, cadence: 'monthly' },
    { id: 'q', type: 'technical_checks', quantity: 1, cadence: 'quarterly' },
    { id: 'r', label: 'Review setup', type: 'reviews', quantity: 1, cadence: 'one_time' },
];
const client = rowToClientProject({
    id: 'c', name: 'Acme', organization_id: 'org', status: 'active',
    setup_scope: { mode: 'deliverables', deliverables: lines },
});
const org = { organization: { id: 'org' }, memberships: [{ organizationId: 'org', role: 'member' }], isLoading: false, setOrganization: noop };
function flag(t: TestContext, enabled = true) {
    const key = 'NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED';
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = String(enabled);
}

async function mount(t: TestContext) {
    flag(t);
    const { window } = new JSDOM('<div id="root"></div>', { url: 'https://example.test/' });
    Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement,
        HTMLInputElement: window.HTMLInputElement, FormData: window.FormData, IS_REACT_ACT_ENVIRONMENT: true });
    const { createRoot } = await import('react-dom/client');
    const container = document.getElementById('root')!;
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); window.close(); });
    const render = (child: React.ReactElement) => act(async () => root.render(h(OrganizationContext.Provider, { value: org }, child)));
    const click = (label: string) => act(async () => [...container.querySelectorAll('button')].find(b => b.textContent === label)!.click());
    const change = (selector: string, value: string) => act(async () => {
        const field = container.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
        field.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    return { container, render, click, change };
}

function fixture(mode = 'deliverables') {
    const calls: { path: string; body: Record<string, string> }[] = [];
    const row = {
        id: 'piece', client_id: 'c', organization_id: 'org', plan_line_id: 'a', commitment_id: 'ca',
        slot_index: 1, title: 'SEO Articles #1', content_type: 'articles', stage: 'brief', period_key: '2026-03',
        assignee_id: null, due_on: null, linked_task_id: 'task',
    };
    const db = createClient('https://example.test', 'test', {
        accessToken: async () => null,
        global: { fetch: async (input, init) => {
            const url = new URL(String(input));
            const path = url.pathname.split('/').pop()!;
            const body = JSON.parse(String(init?.body || '{}'));
            calls.push({ path, body });
            if (path === 'deliverable_pieces') {
                assert.match(url.searchParams.get('select')!, /clients!inner/);
                assert.equal(url.searchParams.get('clients.status'), 'eq.active');
                const plan = url.searchParams.get('clients.setup_scope->>mode') === 'eq.' + mode;
                return Response.json(plan ? [row] : []);
            }
            if (path === 'ensure_deliverables_plan_pieces') return Response.json([
                row, { ...row, id: 'second', title: 'SEO Articles #2', slot_index: 2, stage: 'published',
                    proof_url: 'https://example.test/live', shipped_at: '2026-03-03T18:00:00Z' },
                { ...row, id: 'q', title: 'Quarterly audit', plan_line_id: 'q', period_key: '2026-Q1' },
                { ...row, id: 'r', title: 'Review system', plan_line_id: 'r', period_key: 'one_time' },
            ]);
            if (path === 'mark_deliverable_piece_shipped') {
                if (body.p_proof_url === 'https://example.test/reject') {
                    return Response.json({ message: 'Proof rejected by server.' }, { status: 400 });
                }
                return Response.json({ ...row, stage: 'published', proof_url: body.p_proof_url, proof_note: body.p_proof_note,
                    shipped_at: '2026-03-04T18:00:00Z' });
            }
            return Response.json({ ...row, assignee_id: body.p_assignee_id, due_on: body.p_due_on });
        } },
    });
    const loadPeriod = async (client: { id: string }, date: string) => ({
        db, commitments: [], owners: [{ id: 'staff', name: 'Staff member' }],
        pieces: await ensureDeliverablesPlanPieces(db, client.id, date),
    });
    return { calls, db, loadPeriod };
}

for (const variant of ['classic', 'approved'] as const) {
    test(variant + ' renders period totals, assignments, proof and refreshed progress across quarter boundaries', async t => {
        const { render, container, change, click } = await mount(t);
        const { calls, loadPeriod } = fixture();
        await render(h(DeliverablesPlanTracker, { variant, client, initialMonth: '2026-03', loadPeriod }));
        assert.match(container.textContent!, /1 of 4 shipped this period/);
        for (const text of ['SEO Articles · Monthly', '1 / 2 shipped', 'Technical checks · Quarterly', 'Q1 2026', 'Review setup · One-time', '0 / 1 shipped']) {
            assert.ok(container.textContent!.includes(text), text);
        }
        assert.equal(container.querySelector('a')?.href, 'https://example.test/live');
        await change('select', 'staff');
        assert.equal(calls.at(-1)?.body.p_assignee_id, 'staff');
        await change('input[type=date]', '2026-03-21');
        assert.equal(calls.at(-1)?.body.p_due_on, '2026-03-21');
        await click('Mark shipped');
        assert.equal(calls.length, 3);
        const url = container.querySelector<HTMLInputElement>('input[name=proofUrl]')!;
        url.value = 'https://example.test/reject';
        await click('Confirm shipped');
        assert.equal(container.querySelector('[role=alert]')?.textContent, 'Proof rejected by server.');
        assert.match(container.textContent!, /1 of 4/);
        url.value = 'https://example.test/new';
        container.querySelector<HTMLTextAreaElement>('textarea')!.value = 'New post';
        await click('Confirm shipped');
        assert.match(container.textContent!, /2 of 4 shipped/);
        assert.match(container.textContent!, /New post/);
        await click('Reopen');
        assert.equal(calls.at(-1)?.path, 'reopen_deliverable_piece');
        assert.match(container.textContent!, /1 of 4 shipped/);
        await change('input[type=month]', '2026-04');
        assert.equal(calls.at(-1)?.body.p_reference_date, '2026-04-01');
        assert.match(container.textContent!, /0 of 4 shipped.*Q2 2026.*Review system/);
        assert.doesNotMatch(container.textContent!, /Quarterly audit|SEO Articles #2/);
    });
}

test('onboarding, read-only review and a missing migration keep promises visible without generation', async t => {
    const { render, container } = await mount(t);
    const { loadPeriod, calls } = fixture();
    await render(h(DeliverablesPlanTracker, { client: { ...client, status: 'Onboarding' }, loadPeriod }));
    assert.match(container.textContent!, /SEO Articles/);
    assert.match(container.textContent!, /automatically.*active/i);
    assert.equal(calls.length, 0);
    await render(h(DeliverablesPlanTracker, { client, readOnly: true, loadPeriod: async () => { throw Error('missing column'); } }));
    assert.match(container.textContent!, /Review setup/);
    assert.equal(container.querySelector('input,button,[role=alert]'), null);
    await render(h(DeliverablesPlanTracker, { key: 'loaded', client, initialMonth: '2026-03', readOnly: true,
        loadPeriod: async () => ({ commitments: [], owners: [], pieces: [] }) }));
    assert.match(container.textContent!, /SEO Articles · Monthly.*0 \/ 2 shipped/);
    assert.equal(container.querySelector('input,button,[role=alert]'), null);
});

test('content needs a live URL, other work accepts a link or a short note, only confirmation writes', async t => {
    const { render, container, click } = await mount(t);
    const { db, calls } = fixture();
    const [piece] = await ensureDeliverablesPlanPieces(db, 'c', '2026-03-01');
    for (const contentType of ['articles', 'page_improvements', 'blog', 'gbp_upkeep', 'reviews', 'technical_checks', 'other'] as const) {
        const required = ['articles', 'page_improvements', 'blog'].includes(contentType);
        const before = calls.length;
        await render(h(ShippingForm, { key: contentType, piece: { ...piece, contentType }, db, onCancel: noop, onShipped: noop }));
        assert.ok(container.textContent!.includes(required ? 'Live URL (required)' : 'Proof link or short note (required)'));
        const note = container.querySelector('textarea')!;
        note.value = required ? 'Published' : 'ab';
        await click('Confirm shipped');
        assert.match(container.querySelector('[role=alert]')!.textContent!, /HTTP/);
        assert.equal(calls.length, before);
        if (!required) {
            note.value = 'Verified';
            await click('Confirm shipped');
            assert.equal(calls.at(-1)?.body.p_proof_note, 'Verified');
        }
        note.value = '';
        container.querySelector<HTMLInputElement>('input[name=proofUrl]')!.value = 'https://example.test/live';
        await click('Confirm shipped');
        assert.equal(calls.at(-1)?.body.p_proof_url, 'https://example.test/live');
    }
});

test('linked task prompt is opt-in, only on a Done transition, quietly tolerates missing links or migration, never auto-ships', async t => {
    const { render, container, click } = await mount(t);
    const { db, calls } = fixture();
    const completed = { id: 'task', status: 'done' as const };
    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = 'false';
    assert.equal(await pieceForCompletion(db, 'todo', completed), null);
    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = 'true';
    assert.equal(await pieceForCompletion(db, 'done', completed), null);
    assert.equal(await pieceForCompletion(db, 'todo', { ...completed, status: 'in_progress' }), null);
    assert.equal(calls.length, 0);
    for (const mode of ['monthly', 'custom']) {
        assert.equal(await pieceForCompletion(fixture(mode).db, 'todo', completed), null);
    }
    const piece = await pieceForCompletion(db, 'todo', completed);
    assert.ok(piece);
    await render(h(LinkedPiecePrompt, { db, piece, onDismiss: noop }));
    assert.match(container.textContent!, /SEO Articles #1.*still open/);
    await click('Mark shipped');
    await click('Confirm shipped');
    assert.match(container.textContent!, /live HTTP/);
    assert.deepEqual(calls.map(c => c.path), ['deliverable_pieces']);
    for (const response of [Response.json([]), Response.json({ message: 'missing column' }, { status: 400 })]) {
        const missing = createClient('https://example.test', 'test', { accessToken: async () => null, global: { fetch: async () => response } });
        assert.equal(await pieceForCompletion(missing, 'todo', completed), null);
    }
});

test('flag off, history, Monthly and Custom preserve the existing layouts', t => {
    flag(t, false);
    const router = { back: noop, forward: noop, push: noop, replace: noop, refresh: noop, hmrRefresh: noop, prefetch: noop };
    function markup(candidate: typeof client, historyRequested = false) {
        return renderToStaticMarkup(h(OrganizationContext.Provider, { value: org },
            h(AppRouterContext.Provider, { value: router },
                h(WorkspaceDeliverablesTab, { client: candidate, historyRequested }),
                h(Delivery, { clients: [candidate], items: [], month: 'March', manage: noop, open: noop }))));
    }
    assert.doesNotMatch(markup(client), /Promised vs shipped/);
    const others = ['monthly', 'custom'].map(mode => ({ ...client, setupScope: { ...client.setupScope!, mode } }));
    const original = others.map(c => markup(c));
    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = 'true';
    assert.deepEqual(others.map(c => markup(c)), original);
    assert.match(markup(client, true), /Previous month/);
    assert.match(markup(client), /Promised vs shipped/);
});
