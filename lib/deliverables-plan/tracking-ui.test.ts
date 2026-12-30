import assert from 'node:assert/strict';
import { createRequire, Module } from 'node:module';
import test, { type TestContext } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { JSDOM } from 'jsdom';
import React, { act, createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { ensureDeliverablesPlanPieces } from './tracking-db';
import type { DeliverablePlanLine } from './types';

Object.assign(globalThis, { React });
// Keep the actual browser queries and RPC mappers, with a local transport for every component.
const require = createRequire(import.meta.url);
require.extensions['.css'] = () => undefined;
let browserDb: ReturnType<typeof createClient> | null = null;
const clientPath = require.resolve('../supabase/client');
const stub = new Module(clientPath);
stub.exports = { createClient: () => browserDb };
stub.loaded = true;
require.cache[clientPath] = stub;
const { Delivery } = require('../../components/approved/Delivery');
const { WorkspaceDeliverablesTab } = require('../../components/deliverables/ClientDeliverablesTab');
const { DeliverablesPlanTracker } = require('../../components/deliverables/DeliverablesPlanTracker');
const { LinkedPiecePrompt, pieceForCompletion } = require('../../components/deliverables/LinkedPiecePrompt');
const { ShippingForm } = require('../../components/deliverables/ShippingForm');
const { OrganizationContext } = require('../../components/providers/organization-provider');
const { rowToClientProject } = require('../supabase/clients');
const noop = () => {};
const lines: DeliverablePlanLine[] = [
    { id: 'a', label: 'SEO Articles', type: 'articles', quantity: 2, cadence: 'monthly' },
    { id: 'q', type: 'technical_checks', quantity: 1, cadence: 'quarterly' },
    { id: 'r', label: 'Review setup', type: 'reviews', quantity: 1, cadence: 'one_time' },
];
const client = rowToClientProject({
    id: 'c', name: 'Acme', organization_id: 'org', status: 'active', launch_date: '2025-12-01',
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
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T15:00:00Z') });
    t.after(() => { browserDb = null; });
    t.mock.method(globalThis, 'fetch', async () => Response.json({ enabled: false, items: [] }));
    const { window } = new JSDOM('<div id="root"></div>', { url: 'https://example.test/' });
    Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement,
        self: window, Element: window.Element, Node: window.Node, SVGElement: window.SVGElement,
        localStorage: window.localStorage, MutationObserver: window.MutationObserver, NodeFilter: window.NodeFilter,
        getComputedStyle: window.getComputedStyle.bind(window), CustomEvent: window.CustomEvent,
        HTMLTextAreaElement: window.HTMLTextAreaElement, HTMLSelectElement: window.HTMLSelectElement,
        HTMLInputElement: window.HTMLInputElement, FormData: window.FormData, IS_REACT_ACT_ENVIRONMENT: true });
    Object.assign(window.HTMLElement.prototype, { attachEvent: noop, detachEvent: noop });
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
    const calls: { path: string; body: Record<string, string>; params: URLSearchParams }[] = [];
    const options = { past: false, missing: false };
    const task = { id: 'draft', title: 'Draft the guide', status: 'todo' };
    const row = {
        id: 'piece', client_id: 'c', organization_id: 'org', plan_line_id: 'a', commitment_id: 'ca',
        slot_index: 1, title: 'SEO Articles #1', content_type: 'articles', stage: 'brief', period_key: '2026-03',
        assignee_id: null, due_on: '2026-03-31T00:00:00+00:00', linked_task_id: 'task',
    };
    const past = { ...row, id: 'past', title: 'Old article', period_key: '2026-02', stage: 'draft' };
    const db = createClient('https://example.test', 'test', {
        auth: { persistSession: false, autoRefreshToken: false, storageKey: crypto.randomUUID() },
        global: { fetch: async (input, init) => {
            const url = new URL(String(input));
            const path = url.pathname.split('/').pop()!;
            const body = JSON.parse(String(init?.body || '{}'));
            const params = url.searchParams;
            calls.push({ path, body, params });
            if (path === 'tasks') return Response.json([task, { id: 'task', title: 'Review copy', status: 'done' }]);
            if (path === 'clients') return Response.json({});
            if (path === 'organization_members') return Response.json([{ user_id: 'staff', role: 'member', user: { full_name: 'Staff member' } }]);
            if (path === 'deliverable_commitments') return Response.json([
                { id: 'cq', cadence: 'quarterly', starts_on: '2026-02-15', custom_fields: { deliverablesPlan: true, lineId: 'q' } },
            ]);
            if (path === 'deliverable_pieces') {
                if (options.missing) return Response.json({ message: 'missing column' }, { status: 400 });
                if (params.has('or')) return Response.json(options.past ? [past] : []);
                if (!params.has('linked_task_id')) return Response.json([
                    { ...row, period_key: '2026-12', stage: 'published' },
                    { ...row, id: 'quarter', period_key: '2026-Q4', plan_line_id: 'q', stage: 'published' },
                    { ...row, id: 'prior', period_key: '2026-11', stage: 'published' },
                ]);
                if (params.get('linked_task_id') !== 'eq.' + row.linked_task_id) return Response.json([]);
                assert.match(url.searchParams.get('select')!, /clients!inner/);
                assert.equal(url.searchParams.get('clients.status'), 'eq.active');
                const plan = url.searchParams.get('clients.setup_scope->>mode') === 'eq.' + mode;
                return Response.json(plan ? [row] : []);
            }
            if (path === 'ensure_deliverables_plan_pieces') return Response.json([
                row, { ...row, id: 'second', title: 'SEO Articles #2', slot_index: 2, stage: 'published',
                    proof_url: 'https://example.test/live', shipped_at: '2026-03-03T18:00:00Z' },
                { ...row, id: 'q', title: 'Quarterly audit', stage: 'approved', plan_line_id: 'q', period_key: '2026-Q1' },
                { ...row, id: 'r', title: 'Review system', stage: 'delivered', plan_line_id: 'r', period_key: 'one_time' },
            ]);
            const target = body.p_piece_id === past.id ? past : row;
            if (path === 'update_deliverable_plan_piece') {
                if (body.p_title) target.title = body.p_title;
                if (body.p_linked_task_id) target.linked_task_id = body.p_linked_task_id;
                if (body.p_clear_linked_task) target.linked_task_id = null;
                if (body.p_assignee_id) target.assignee_id = body.p_assignee_id;
                if (body.p_due_on) target.due_on = body.p_due_on;
                return Response.json(target);
            }
            if (path === 'mark_deliverable_piece_shipped') {
                if (body.p_proof_url === 'https://example.test/reject') {
                    return Response.json({ message: 'Proof rejected by server.' }, { status: 400 });
                }
                return Response.json({ ...target, stage: 'published', proof_url: body.p_proof_url, proof_note: body.p_proof_note,
                    shipped_at: '2026-03-04T18:00:00Z' });
            }
            return Response.json({ ...row, assignee_id: body.p_assignee_id, due_on: body.p_due_on });
        } },
    });
    const loadPeriod = async (client: { id: string }, date: string) => ({
        db, date, tasks: [], pastOpenPieces: [], commitments: [], owners: [{ id: 'staff', name: 'Staff member' }],
        pieces: await ensureDeliverablesPlanPieces(db, client.id, date),
    });
    browserDb = db;
    return { calls, db, loadPeriod, options, task };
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
        loadPeriod: async () => ({ date: '2026-03-01', commitments: [], owners: [], pieces: [], tasks: [], pastOpenPieces: [] }) }));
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

test('the picker clamps initial and edited months to the first active quarter and Pacific today before generation', async t => {
    const { render, container, change } = await mount(t);
    const { calls } = fixture();
    await render(h(DeliverablesPlanTracker, { client, initialMonth: '2020-01' }));
    const picker = () => container.querySelector<HTMLInputElement>('input[type=month]')!;
    assert.equal(picker().min, '2026-01');
    assert.equal(picker().max, '2026-12');
    assert.equal(picker().value, '2026-01');
    await change('input[type=month]', '2035-01');
    assert.equal(picker().value, '2026-12');
    await change('input[type=month]', '2025-12');
    assert.equal(picker().value, '2026-01');
    assert.deepEqual(calls.filter(c => c.path === 'ensure_deliverables_plan_pieces').map(c => c.body.p_reference_date),
        ['2026-01-01', '2026-12-01', '2026-01-01']);
});

test('row stages, default dates and rename controls reflect saved values and cancel without writing', async t => {
    const { render, container, click, change } = await mount(t);
    const { calls } = fixture();
    await render(h(DeliverablesPlanTracker, { client, initialMonth: '2026-03' }));
    assert.match(container.textContent!, /SEO Articles #1.*Not started.*SEO Articles #2.*Shipped/);
    assert.match(container.textContent!, /Quarterly audit.*In progress.*Review system.*In progress/);
    assert.equal(container.querySelector<HTMLInputElement>('input[type=date]')!.value, '2026-03-31');
    const selector = 'input[aria-label^="Title for"]';
    const press = (key: string) => act(async () => {
        container.querySelector(selector)!.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key }));
    });
    const updates = () => calls.filter(c => c.path === 'update_deliverable_plan_piece').map(c => c.body);
    await click('Rename');
    await change(selector, 'Discard');
    await press('Escape');
    assert.equal(container.querySelector(selector), null);
    await click('Rename');
    await click('Cancel');
    assert.deepEqual(updates(), []);
    await click('Rename');
    await change(selector, '   ');
    await press('Enter');
    assert.deepEqual(updates(), []);
    await change(selector, '  Kitchen Remodel Cost Guide  ');
    await press('Enter');
    assert.deepEqual(updates(), [{ p_piece_id: 'piece', p_title: 'Kitchen Remodel Cost Guide' }]);
    assert.match(container.textContent!, /Kitchen Remodel Cost Guide/);
    await click('Rename');
    await change(selector, 'Edited title');
    await click('Save');
    assert.equal(updates().at(-1)?.p_title, 'Edited title');
    assert.match(container.textContent!, /Edited title/);
});

test('linking a client task prompts for proof only after Done is saved in TaskDetailModal', async t => {
    const { render, container, click, change } = await mount(t);
    const { calls, task } = fixture();
    await render(h(DeliverablesPlanTracker, { client, initialMonth: '2026-03' }));
    const picker = 'select[aria-label="Linked task for SEO Articles #1"]';
    const select = container.querySelector<HTMLSelectElement>(picker);
    assert.ok(select);
    assert.equal(select.value, 'task');
    assert.match(select.textContent!, /No linked task.*Draft the guide.*Review copy/);
    const query = calls.find(c => c.path === 'tasks')!.params;
    assert.equal(query.get('select'), 'id,title,status');
    assert.equal(query.get('client_id'), 'eq.c');
    await change(picker, '');
    assert.deepEqual(calls.at(-1)?.body, { p_piece_id: 'piece', p_clear_linked_task: true });
    assert.equal(select.value, '');
    await change(picker, task.id);
    assert.deepEqual(calls.at(-1)?.body, { p_piece_id: 'piece', p_linked_task_id: task.id });
    assert.equal(select.value, task.id);

    const { TimerContext } = require('../../components/providers/timer-provider');
    const { TaskDetailModal } = require('../../components/tasks/TaskDetailModal');
    const current = { ...task, clientId: 'c', organizationId: 'org', priority: 'medium', tags: [], assignees: [], subtasks: [] };
    await render(h(TimerContext.Provider, { value: { runningTimer: null, pausedTimers: [] } },
        h(TaskDetailModal, { task: current, isOpen: true, embedded: true, onClose: noop, onUpdate: noop,
            taskReaders: {
                getTask: async () => ({ task: current, subtasks: [], loggedHours: 0 }),
                getTaskComments: async () => [], getTaskTimeLogs: async () => [], getClientBasecampConfig: async () => null,
            },
            saveTask: async (id: string, patch: object) => ({ success: true, data: { ...current, id, ...patch } }),
        })));
    await change('[data-testid=task-status-field]', 'done');
    assert.doesNotMatch(container.textContent!, /Linked deliverable/);
    await click('Today');
    assert.match(container.textContent!, /Linked deliverable “SEO Articles #1” is still open/);
    assert.equal(container.querySelector('input[name=proofUrl]'), null);
    await click('Mark shipped');
    assert.ok(container.querySelector('input[name=proofUrl]'));
    assert.ok(!calls.some(c => c.path === 'mark_deliverable_piece_shipped'));
});

test('earlier work stays separate, editable and open until proof is confirmed', async t => {
    const { render, container, click, change } = await mount(t);
    const { calls, options } = fixture();
    options.past = true;
    await render(h(DeliverablesPlanTracker, { client, initialMonth: '2026-03' }));
    const section = container.querySelector('section[aria-label="Still open from earlier periods"]');
    assert.ok(section);
    assert.match(section.textContent!, /Still open from earlier periods.*Old article.*February 2026/);
    assert.match(section.textContent!, /In progress/);
    assert.match(calls.find(c => c.params.has('or'))!.params.get('or')!, /period_key.lt.2026-03/);
    await change('[aria-label="Owner for Old article"]', 'staff');
    await change('[aria-label="Due date for Old article"]', '2026-02-20');
    assert.deepEqual(calls.at(-1)?.body, { p_piece_id: 'past', p_due_on: '2026-02-20' });
    await act(async () => [...section.querySelectorAll('button')].find(b => b.textContent === 'Mark shipped')!.click());
    await click('Confirm shipped');
    assert.match(section.textContent!, /live HTTP/);
    section.querySelector<HTMLInputElement>('input[name=proofUrl]')!.value = 'https://example.test/old';
    await click('Confirm shipped');
    assert.equal(calls.at(-1)?.body.p_piece_id, 'past');
    assert.doesNotMatch(container.textContent!, /Still open from earlier periods|Old article/);
    assert.match(container.textContent!, /1 of 4 shipped this period/);
});

test('SearchView reads current counts per line, with static fallback and no generation or other plan reads', async t => {
    const { render, container } = await mount(t);
    const { calls, options } = fixture();
    const { SearchView } = require('../../components/approved/SearchView');
    const router = { back: noop, forward: noop, push: noop, replace: noop, refresh: noop, prefetch: noop };
    const overview = (candidate: typeof client) => render(h(AppRouterContext.Provider, { value: router },
        h(PathnameContext.Provider, { value: '/workspace/c' },
            h(SearchParamsContext.Provider, { value: new URLSearchParams() },
                h(SearchView, { client: candidate, clients: [candidate] })))));
    const planCalls = () => calls.filter(c => c.path.startsWith('deliverable') || c.path.startsWith('ensure_'));
    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = 'false';
    await overview(client);
    assert.match(container.textContent!, /Promised deliverables.*SEO Articles/);
    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = 'true';
    for (const mode of ['monthly', 'custom']) {
        await overview({ ...client, setupScope: { ...client.setupScope, mode } });
        assert.doesNotMatch(container.textContent!, /Promised deliverables|shipped this period/);
    }
    await overview({ ...client, status: 'Onboarding' });
    assert.match(container.textContent!, /Promised deliverables.*SEO Articles/);
    assert.equal(planCalls().length, 0);
    await overview(client);
    assert.match(container.textContent!, /2 of 4 shipped this period.*SEO Articles.*1 \/ 2 shipped.*Technical checks.*1 \/ 1 shipped.*Review setup.*0 \/ 1 shipped/);
    assert.deepEqual(planCalls().map(c => c.path).sort(), ['deliverable_commitments', 'deliverable_pieces']);
    assert.equal(planCalls().find(c => c.path === 'deliverable_pieces')!.params.get('period_key'), 'in.(2026-12,2026-Q4,one_time)');
    assert.doesNotMatch(container.textContent!, /Mark shipped|Linked task/);
    options.missing = true;
    await overview({ ...client, id: 'other' });
    assert.match(container.textContent!, /SEO Articles.*2 \/ month/);
    assert.doesNotMatch(container.textContent!, /shipped this period|Tracking is unavailable/);
});
