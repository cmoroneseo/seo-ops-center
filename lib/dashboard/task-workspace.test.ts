import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { DashboardSession } from '../organization/dashboard-session';
import { taskWorkspace } from './task-workspace';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';

const org = '11111111-1111-4111-b111-111111111111';
const owner = '22222222-2222-4222-b222-222222222222';
const env = {
    SEO_OPS_OWNER_PILOT: 'true', SEO_OPS_OWNER_ORG_ID: org, SEO_OPS_OWNER_USER_ID: owner,
    SEO_OPS_TASK_PILOT: 'true', SEO_OPS_CLIENT_DIRECTORY: 'true', SEO_OPS_TASK_WORKSPACE: 'true',
};
function session(userId = owner, role = 'owner', organizationId = org) {
    return { organization: { id: organizationId }, memberships: [{ userId, role, organizationId }] } as DashboardSession;
}

test('workspace requires every switch, the configured user, owner role and selected organization', () => {
    assert.deepEqual(taskWorkspace(env, session()), { userId: owner, organizationId: org });
    for (const key of Object.keys(env)) {
        for (const value of [undefined, 'false', '1', '*']) {
            assert.equal(taskWorkspace({ ...env, [key]: value }, session()), null);
        }
    }
    for (const other of [session(org), session(owner, 'admin'), session(owner, 'member'),
        session(owner, 'owner', owner), { ...session(), memberships: [] }]) {
        assert.equal(taskWorkspace(env, other), null);
    }
});

test('read-only fallback, client switching, edit target and reopening a filtered-out creation', async t => {
    const dom = new JSDOM('<body><div id="app"></div></body>', { url: 'http://localhost' });
    Object.assign(globalThis, { React, window: dom.window, document: dom.window.document,
        self: dom.window, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
    const { createRoot } = createRequire(import.meta.url)('react-dom/client');
    const { TaskPilot } = await import('../../components/approved/TaskPilot');
    const { pilotTasks } = await import('./task-pilot');
    const root = createRoot(document.getElementById('app'));
    t.after(() => { act(() => root.unmount()); dom.window.close(); });
    const clients = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }];
    const tasks = pilotTasks([{ id: 'task', title: 'Check title', organization_id: org, client_id: 'b',
        status: 'todo', assignee_ids: [], blocked_reason: null, status_history: [], parent_task_id: null,
        deliverable_id: null, deliverable: null, due_date: null }], org, new Map([['b', 'Beta']]), new Map());
    const props = { userId: owner, initialClient: 'a', data: { clients, tasks } };
    const calls: unknown[][] = [];
    const editor = { pending: false, error: '', open: (...args: unknown[]) => { calls.push(args); },
        created: { clientId: 'a', id: 'new', title: 'Created task' } };
    const button = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === name);
    await act(async () => root.render(createElement(TaskPilot, props)));
    assert.match(document.body.textContent!, /Read-only pilot/);
    assert.equal(button('New task'), undefined);
    await act(async () => root.render(createElement(TaskPilot, { ...props, editor })));
    await act(async () => button('New task')!.click());
    const picker = document.querySelector<HTMLSelectElement>('select[aria-label="Client"]')!;
    await act(async () => {
        picker.value = 'b';
        picker.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await act(async () => button('New task')!.click());
    await act(async () => document.querySelector('summary')!.click());
    await act(async () => button('Edit task')!.click());
    await act(async () => button('Open task')!.click());
    assert.deepEqual(calls, [['a'], ['b'], ['b', 'task'], ['a', 'new']]);
    await act(async () => root.render(createElement(TaskPilot, { ...props,
        editor: { ...editor, pending: true, error: 'Access changed' } })));
    assert.equal(button('New task')!.getAttribute('aria-disabled'), 'true');
    assert.equal(button('Edit task')!.getAttribute('aria-disabled'), 'true');
    assert.equal(document.querySelector('[role=alert]')?.textContent, 'Access changed');
});

test('operations require the owner workspace and each area’s switches', async () => {
    const { ownerOperations } = await import('./task-workspace');
    const all = { ...env, SEO_OPS_OPERATIONS_WORKSPACE: 'true', SEO_OPS_DELIVERABLE_PILOT: 'true',
        SEO_OPS_CAMPAIGN_PILOT: 'true', NEXT_PUBLIC_CAMPAIGN_WORKSPACE: 'true' };
    for (const area of ['clients', 'deliverables', 'campaigns'] as const) {
        assert.deepEqual(ownerOperations(all, session(), area), { organizationId: org, userId: owner });
        assert.equal(ownerOperations(env, session(), area), null);
        assert.equal(ownerOperations(all, session(org), area), null);
        assert.equal(ownerOperations(all, session(owner, 'admin'), area), null);
        assert.equal(ownerOperations({ ...all, SEO_OPS_TASK_WORKSPACE: 'false' }, session(), area), null);
    }
    assert.equal(ownerOperations({ ...all, SEO_OPS_DELIVERABLE_PILOT: 'false' }, session(), 'deliverables'), null);
    for (const key of ['NEXT_PUBLIC_CAMPAIGN_WORKSPACE', 'SEO_OPS_CAMPAIGN_PILOT'])
        assert.equal(ownerOperations({ ...all, [key]: 'false' }, session(), 'campaigns'), null);
});
