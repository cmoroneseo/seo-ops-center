import assert from 'node:assert/strict';
import { createRequire, Module } from 'node:module';
import test, { type TestContext } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { JSDOM } from 'jsdom';
import React, { act, createElement as h } from 'react';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { PathnameContext, SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { readFileSync } from 'node:fs';
import type { DeliverablePlanPiece } from './tracking';
import type { DeliverablePlanLine } from './types';

Object.assign(globalThis, { React });
const require = createRequire(import.meta.url);
require.extensions['.css'] = () => undefined;
let browserDb: ReturnType<typeof createClient> | null = null;
const clientPath = require.resolve('../supabase/client');
const stub = new Module(clientPath);
stub.exports = { createClient: () => browserDb };
stub.loaded = true;
require.cache[clientPath] = stub;
const { DeliverablesPlanView } = require('../../components/approved/DeliverablesPlanView');
const { SearchView } = require('../../components/approved/SearchView');
const { OrganizationContext } = require('../../components/providers/organization-provider');
const { rowToClientProject } = require('../supabase/clients');
const noop = () => {};
const lines: DeliverablePlanLine[] = [
    { id: 'a', label: 'SEO Articles', type: 'articles', quantity: 2, cadence: 'monthly' },
    { id: 'g', label: 'GBP upkeep', type: 'gbp_upkeep', quantity: 1, cadence: 'monthly' },
    { id: 'q', type: 'technical_checks', quantity: 1, cadence: 'quarterly' },
    { id: 'r', label: 'Review-request setup', type: 'reviews', quantity: 1, cadence: 'one_time' },
];
const client = rowToClientProject({
    id: 'c', name: 'Sample Lucaci Construction', organization_id: 'org', status: 'active', launch_date: '2025-12-01',
    setup_scope: { mode: 'deliverables', deliverables: lines },
});
const staff = { organization: { id: 'org' }, memberships: [{ organizationId: 'org', role: 'member' }], isLoading: false, setOrganization: noop };
const viewer = { ...staff, memberships: [{ organizationId: 'org', role: 'viewer' }] };

function flag(t: TestContext, enabled = true) {
    const key = 'NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED';
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = String(enabled);
}

async function mount(t: TestContext, org = staff) {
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
        HTMLInputElement: window.HTMLInputElement, HTMLDialogElement: window.HTMLDialogElement,
        FormData: window.FormData, IS_REACT_ACT_ENVIRONMENT: true });
    Object.assign(window.HTMLElement.prototype, { attachEvent: noop, detachEvent: noop });
    if (window.HTMLDialogElement && !window.HTMLDialogElement.prototype.showModal) {
        window.HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
        window.HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
    }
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

function fixture() {
    const calls: { path: string; body: Record<string, string>; params: URLSearchParams }[] = [];
    const options = { past: true };
    const task = { id: 'draft', title: 'Draft the guide', status: 'todo' };
    const row = {
        id: 'piece', client_id: 'c', organization_id: 'org', plan_line_id: 'a', commitment_id: 'ca',
        slot_index: 1, title: 'Articles #1', content_type: 'articles', stage: 'brief', period_key: '2026-12',
        assignee_id: null, due_on: '2026-12-31T00:00:00+00:00', linked_task_id: null,
    };
    const past = { ...row, id: 'past', title: 'Old article', period_key: '2026-11', stage: 'brief' };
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
            if (path === 'organization_members') return Response.json([
                { user_id: 'staff', role: 'member', user: { full_name: 'Carlos Morones', email: 'carlos@example.test' } },
            ]);
            if (path === 'deliverable_commitments') return Response.json([
                { id: 'ca', cadence: 'monthly', starts_on: '2025-12-01', is_active: true, custom_fields: { deliverablesPlan: true, lineId: 'a' } },
                { id: 'cg', cadence: 'monthly', starts_on: '2025-12-01', is_active: true, custom_fields: { deliverablesPlan: true, lineId: 'g' } },
                { id: 'cq', cadence: 'quarterly', starts_on: '2025-12-01', is_active: true, custom_fields: { deliverablesPlan: true, lineId: 'q' } },
                { id: 'cr', cadence: 'one_time', starts_on: '2025-12-01', is_active: true, custom_fields: { deliverablesPlan: true, lineId: 'r' } },
            ]);
            const current = [
                { ...row, id: 'shipped', title: 'Kitchen Remodel Cost Guide', stage: 'published',
                    proof_url: 'https://example.test/live', proof_note: 'Published & indexed',
                    shipped_at: '2026-12-29T18:00:00Z', assignee_id: 'staff' },
                row,
                { ...row, id: 'gbp', title: 'GBP upkeep', plan_line_id: 'g', content_type: 'gbp_upkeep',
                    stage: 'published', proof_note: 'Updated holiday hours', shipped_at: '2026-12-29T18:00:00Z' },
                { ...row, id: 'tech', title: 'Technical checks', plan_line_id: 'q', content_type: 'technical_checks',
                    period_key: '2026-Q4', stage: 'brief' },
                { ...row, id: 'review', title: 'Review-request setup', plan_line_id: 'r', content_type: 'reviews',
                    period_key: 'one_time', stage: 'brief' },
            ];
            if (path === 'deliverable_pieces') {
                if (params.has('or')) return Response.json(options.past ? [past] : []);
                return Response.json(current);
            }
            if (path === 'ensure_deliverables_plan_pieces') return Response.json(current);
            const target = [past, ...current].find(piece => piece.id === body.p_piece_id) ?? row;
            if (path === 'update_deliverable_plan_piece') {
                if (body.p_title) target.title = body.p_title;
                if (body.p_linked_task_id) target.linked_task_id = body.p_linked_task_id;
                if (body.p_clear_linked_task) target.linked_task_id = null;
                return Response.json({ ...row, ...target });
            }
            if (path === 'mark_deliverable_piece_shipped') {
                if (body.p_proof_url === 'https://example.test/reject') {
                    return Response.json({ message: 'Proof rejected by server.' }, { status: 400 });
                }
                return Response.json({ ...target, stage: 'published', proof_url: body.p_proof_url, proof_note: body.p_proof_note,
                    shipped_at: '2026-12-20T18:00:00Z' });
            }
            return Response.json(row);
        } },
    });
    browserDb = db;
    return { calls, db, options, task };
}

function searchTree(query: string, pushes: string[], candidate = client) {
    const router = {
        back: noop, forward: noop, refresh: noop, prefetch: noop, replace: (href: string) => pushes.push(href),
        push: (href: string) => pushes.push(href),
    };
    return h(AppRouterContext.Provider, { value: router },
        h(PathnameContext.Provider, { value: '/workspace/c' },
            h(SearchParamsContext.Provider, { value: new URLSearchParams(query) },
                h(SearchView, { client: candidate, clients: [candidate] }))));
}

test('the redesigned tracker shows shipped and Not started items, rename, linked tasks, proof, and earlier open work', async t => {
    const { render, container, click, change } = await mount(t);
    const { calls, task } = fixture();
    await render(h(DeliverablesPlanView, { client, initialMonth: '2026-12' }));
    assert.match(container.textContent!, /2 of 5 shipped this period/);
    assert.match(container.textContent!, /Kitchen Remodel Cost Guide.*Shipped/);
    assert.match(container.textContent!, /Articles #1.*Not started/);
    assert.match(container.textContent!, /Still open from earlier periods.*Old article.*November 2026/);
    assert.equal(container.querySelector('article')?.className, 'planTracker');
    assert.equal(container.querySelector('.native'), null);
    assert.equal(container.querySelectorAll('.planBtn.primary').length, 0);

    const rename = [...container.querySelectorAll('button')].find(button =>
        button.textContent === 'Rename' && button.parentElement?.textContent?.includes('Articles #1'));
    await act(async () => rename!.click());
    const selector = 'input[aria-label="Title for Articles #1"]';
    await change(selector, 'Neighborhood patio guide');
    await act(async () => container.querySelector(selector)!.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })));
    assert.equal(calls.filter(c => c.path === 'update_deliverable_plan_piece').at(-1)?.body.p_title, 'Neighborhood patio guide');
    assert.match(container.textContent!, /Neighborhood patio guide/);

    const picker = 'select[aria-label="Linked task for Neighborhood patio guide"]';
    await change(picker, task.id);
    assert.deepEqual(calls.at(-1)?.body, { p_piece_id: 'piece', p_linked_task_id: task.id });

    await click('Mark shipped');
    const dialog = container.querySelector('dialog.planProof');
    assert.ok(dialog);
    assert.match(dialog!.querySelector('legend')!.textContent!, /^Mark shipped$/);
    assert.match(dialog!.textContent!, /Live URL \(required\)/);
    assert.doesNotMatch(dialog!.querySelector('legend')!.textContent!, /Live URL/);
    const url = container.querySelector<HTMLInputElement>('input[name=proofUrl]')!;
    url.value = 'https://example.test/reject';
    await click('Confirm shipped');
    assert.equal(container.querySelector('[role=alert]')?.textContent, 'Proof rejected by server.');
    url.value = 'https://example.test/new';
    await click('Confirm shipped');
    assert.match(container.textContent!, /3 of 5 shipped this period/);
});

test('overdue badges mark unshipped work due before today, including earlier periods', async t => {
    const { render, container } = await mount(t);
    const piece = (over: Partial<DeliverablePlanPiece>): DeliverablePlanPiece => ({
        id: 'piece', organizationId: 'org', clientId: 'c', commitmentId: 'ca', planLineId: 'a',
        periodKey: '2026-12', slotIndex: 1, contractMonthStart: '2026-12-01', title: 'Late article',
        contentType: 'articles', stage: 'brief', assigneeId: null, dueOn: '2026-12-19', notes: null,
        linkedTaskId: null, proofUrl: null, proofNote: null, shippedAt: null, shippedBy: null, ...over,
    });
    await render(h(DeliverablesPlanView, {
        client, initialMonth: '2026-12',
        loadPeriod: async () => ({
            db: {} as never, date: '2026-12-01', commitments: [], owners: [], tasks: [],
            pieces: [
                piece({ id: 'late', title: 'Late article', dueOn: '2026-12-19' }),
                piece({ id: 'today', title: 'Due today', dueOn: '2026-12-20', slotIndex: 2 }),
                piece({ id: 'shipped', title: 'Already shipped', stage: 'published', dueOn: '2026-12-01',
                    planLineId: 'g', commitmentId: 'cg', contentType: 'gbp_upkeep', proofUrl: 'https://example.test/live' }),
            ],
            pastOpenPieces: [piece({ id: 'past', title: 'Old article', periodKey: '2026-11', dueOn: '2026-11-30' })],
        }),
    }));
    const badge = (title: string) => [...container.querySelectorAll('.planRow')]
        .find(row => row.textContent?.includes(title))?.querySelector('.planStatus');
    assert.equal(badge('Late article')?.textContent, 'Overdue');
    assert.equal(badge('Late article')?.className, 'planStatus overdue');
    assert.equal(badge('Due today')?.textContent, 'Not started');
    assert.equal(badge('Already shipped')?.textContent, 'Shipped');
    assert.equal(badge('Old article')?.textContent, 'Overdue');
    assert.equal(badge('Old article')?.className, 'planStatus overdue');
});

test('viewers see a read-only redesigned tracker without generation or edit controls', async t => {
    const { render, container } = await mount(t, viewer);
    const { calls } = fixture();
    await render(h(DeliverablesPlanView, { client, initialMonth: '2026-12' }));
    assert.match(container.textContent!, /Promised vs shipped.*Kitchen Remodel Cost Guide.*Shipped.*Carlos Morones.*Articles #1.*Not started/);
    assert.equal(container.querySelector('input,select,button,[role=alert]'), null);
    assert.equal(calls.some(c => c.path === 'ensure_deliverables_plan_pieces'), false);
    assert.equal(calls.some(c => c.path === 'organization_members'), true);
});

test('SearchView Delivery stays in the redesign for plan clients and Classic otherwise', async t => {
    const { render, container } = await mount(t);
    fixture();
    const pushes: string[] = [];
    await render(searchTree('', pushes));
    assert.match(container.textContent!, /2 of 5 shipped this period/);
    assert.doesNotMatch(container.textContent!, /Mark shipped|Linked task/);

    const section = container.querySelector<HTMLSelectElement>('select[aria-label="Workspace section"]')!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(section), 'value')!.set!.call(section, '11');
        section.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.equal(pushes.at(-1), '/workspace/c?tab=overview&studio=deliverables');

    await render(searchTree('tab=overview&studio=deliverables', pushes));
    assert.match(container.textContent!, /Mark shipped/);
    assert.match(container.textContent!, /Still open from earlier periods/);
    assert.equal(container.querySelector('.planTracker') != null, true);

    const monthly = { ...client, setupScope: { ...client.setupScope!, mode: 'monthly' } };
    await render(searchTree('', pushes, monthly));
    const monthlySection = container.querySelector<HTMLSelectElement>('select[aria-label="Workspace section"]')!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(monthlySection), 'value')!.set!.call(monthlySection, '11');
        monthlySection.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.equal(pushes.at(-1), '/workspace/c?tab=deliverables');
});

test('plan tracker tokens stay scoped to the new screens and keep the redesign cobalt accent', () => {
    const css = readFileSync(new URL('../../app/(dashboard)/deliverables-plan.css', import.meta.url), 'utf8');
    const approved = readFileSync(new URL('../../app/(dashboard)/approved.css', import.meta.url), 'utf8');
    assert.match(css, /\.planTracker,\s*dialog\.planProof/);
    assert.match(css, /--plan-accent: #104CFA/);
    assert.match(css, /\.planTracker section\.planLine/);
    assert.match(css, /\.planSummaryCard \.planLineHead/);
    assert.match(css, /\.dark \.planTracker/);
    assert.doesNotMatch(css, /--plan-accent:\s*var\(--(?:brand|primary)/);
    assert.match(css, /--plan-control-border: #7D889A/);
    assert.match(css, /outline: 3px solid var\(--plan-accent\)/);
    assert.match(css, /outline-offset: 2px/);
    assert.doesNotMatch(approved, /planTracker|planProof|--plan-control-border/);
});
