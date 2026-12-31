import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { mergeBasecampTodoSteps } from './todo-steps';
import { createTodoSyncWriter } from './todo-sync-store';

type RouteModule = typeof import('./webhook-route.ts');
type WebhookDependencies = Parameters<RouteModule['createBasecampWebhookPost']>[0];

async function loadRouteModule(): Promise<RouteModule> {
    try {
        return await import('./webhook-route.ts');
    } catch (error) {
        assert.fail(`Basecamp webhook handler must be implemented: ${String(error)}`);
    }
}

function request(
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
) {
    return new Request('https://seo-pm.test/api/integrations/basecamp/webhook', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Basecamp3 Webhook',
            'X-Request-Id': '983c75a3-3dc2-465c-9ade-816aaf660d4e',
            ...headers,
        },
        body: JSON.stringify(body),
    });
}

const completionPayload = {
    id: 1695159515,
    kind: 'todo_completed',
    recording: {
        id: 77,
        type: 'Todo',
        completed: true,
        url: 'https://3.basecampapi.com/5338018/buckets/202/todos/77.json',
    },
    creator: { name: 'Carlos Morones' },
};

const task = {
    id: 'task-a',
    status: 'in_progress',
    statusHistory: [], parentTaskId: null, basecampParentTodoId: null,
    organizationId: 'org-a',
    clientId: 'client-a',
    title: 'Canonical task',
    basecampTodoId: '77',
    basecampProjectId: '202', lastSyncedAt: null,
    due_date: '2026-12-07T00:00:00.000Z',
    description: 'Old description',
    custom_fields: { kept: true },
    assigneeIds: [] as string[],
};

function dependencies(overrides: Record<string, unknown> = {}) {
    const calls = {
        claimed: [] as string[],
        processed: [] as string[],
        updated: [] as string[],
        provider: [] as string[],
        synced: [] as unknown[],
    };
    const value = {
        expectedAccountId: '5338018',
        now: () => '2026-08-24T23:00:00.000Z',
        store: {
            async claimDelivery(delivery: { eventId: string }) {
                calls.claimed.push(delivery.eventId);
                return 'new' as const;
            },
            async markDeliveryProcessed(eventId: string) {
                calls.processed.push(eventId);
            },
            async getTaskByTodoId() {
                return task;
            },
        },
        provider: {
            isConfigured: () => true,
            async readSteps() { assert.fail('to-do reads do not list steps'); },
            async readComment() { assert.fail('to-do reads do not fetch comments'); },
            async getTodo(projectId: string, todoId: string) {
                calls.provider.push(`${projectId}:${todoId}`);
                return { id: 77, completed: true };
            },
        },
        commentStore: {
            async isTimeLogComment() { assert.fail('to-do deliveries do not look for comment echoes'); },
            async findByBasecampId() { assert.fail('to-do deliveries do not look up comments'); },
            async insert() { assert.fail('to-do deliveries do not insert comments'); },
            async updateBody() { assert.fail('to-do deliveries do not update comments'); },
        },
        async resolveAssignees(): Promise<Map<number, string>> { assert.fail('no assignees to resolve'); },
        async syncTodoFields(...args: Parameters<Parameters<RouteModule['createBasecampWebhookPost']>[0]['syncTodoFields']>) {
            if (args[2].length) calls.synced.push(args.slice(1, 5));
            if (args[5]) calls.updated.push(args[5].status);
            return true;
        },
        ...overrides,
    };
    return { value, calls };
}

async function responseBody(response: Response) {
    return await response.json() as Record<string, unknown>;
}

test('accepts a real Basecamp delivery without a custom secret and verifies provider state before completing', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies();
    const post = createBasecampWebhookPost(value);

    const response = await post(request(completionPayload));

    assert.equal(response.status, 200);
    assert.deepEqual(await responseBody(response), {
        ok: true,
        action: 'completed',
        taskId: 'task-a',
    });
    assert.deepEqual(calls.provider, ['202:77']);
    assert.deepEqual(calls.updated, ['done']);
    assert.deepEqual(calls.processed, ['1695159515']);
});

test('uses authenticated provider state instead of trusting a stale completion payload', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo(projectId: string, todoId: string) {
                calls.provider.push(`${projectId}:${todoId}`);
                return { id: 77, completed: false };
            },
        },
        store: {
            async claimDelivery() { return 'new' as const; },
            async markDeliveryProcessed(eventId: string) { calls.processed.push(eventId); },
            async getTaskByTodoId() { return { ...task, status: 'done' }; },
        },
    });
    const post = createBasecampWebhookPost(value);

    const response = await post(request(completionPayload));

    assert.equal(response.status, 200);
    assert.equal((await responseBody(response)).action, 'reopened');
    assert.deepEqual(calls.updated, ['todo']);
});

test('a plan task marked done in Basecamp is marked done here', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        store: {
            async claimDelivery() { return 'new' as const; },
            async markDeliveryProcessed(eventId: string) { calls.processed.push(eventId); },
            async getTaskByTodoId() {
                return { ...task, stage: 'backlog', basecampSyncState: 'ok', status: 'todo' };
            },
        },
    });
    const post = createBasecampWebhookPost(value);
    const response = await post(request(completionPayload));
    assert.equal(response.status, 200);
    assert.deepEqual(await responseBody(response), {
        ok: true,
        action: 'completed',
        taskId: 'task-a',
    });
    assert.deepEqual(calls.updated, ['done']);
});

test('reopening a plan task in Basecamp does not reopen it here', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo() {
                return { id: 77, completed: false };
            },
        },
        store: {
            async claimDelivery() { return 'new' as const; },
            async markDeliveryProcessed(eventId: string, result: string) {
                calls.processed.push(`${eventId}:${result}`);
            },
            async getTaskByTodoId() {
                return { ...task, stage: 'onboarding', basecampSyncState: 'failed', status: 'done' };
            },
        },
    });
    const post = createBasecampWebhookPost(value);
    const response = await post(request({
        ...completionPayload,
        kind: 'todo_uncompleted',
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'plan reopen' });
    assert.deepEqual(calls.processed, ['1695159515:skipped:plan-reopen']);
    assert.deepEqual(calls.updated, []);
});

test('a backlog task that was not pushed by the plan still reopens', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo(projectId: string, todoId: string) {
                calls.provider.push(`${projectId}:${todoId}`);
                return { id: 77, completed: false };
            },
        },
        store: {
            async claimDelivery() { return 'new' as const; },
            async markDeliveryProcessed(eventId: string) { calls.processed.push(eventId); },
            async getTaskByTodoId() {
                return { ...task, stage: 'backlog', basecampSyncState: null, status: 'done' };
            },
        },
    });
    const post = createBasecampWebhookPost(value);
    const response = await post(request(completionPayload));
    assert.equal(response.status, 200);
    assert.equal((await responseBody(response)).action, 'reopened');
    assert.deepEqual(calls.updated, ['todo']);
});

test('deduplicates an already-processed Basecamp event before provider or task work', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        store: {
            async claimDelivery() { return 'processed' as const; },
            async markDeliveryProcessed() { throw new Error('must not mark twice'); },
            async getTaskByTodoId() { throw new Error('task lookup must not run'); },
        },
        provider: {
            isConfigured: () => { throw new Error('provider must not run'); },
            async getTodo() { throw new Error('provider must not run'); },
        },
    });
    const post = createBasecampWebhookPost(value);

    const response = await post(request(completionPayload));

    assert.equal(response.status, 200);
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'duplicate' });
    assert.deepEqual(calls.updated, []);
});

test('acknowledges irrelevant Basecamp events without calling the provider', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => { throw new Error('provider must not run'); },
            async getTodo() { throw new Error('provider must not run'); },
        },
    });
    const post = createBasecampWebhookPost(value);

    const response = await post(request({
        ...completionPayload,
        id: 1695159904,
        kind: 'todo_created',
    }));

    assert.equal(response.status, 200);
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'todo_created' });
    assert.deepEqual(calls.provider, []);
    assert.deepEqual(calls.processed, ['1695159904']);
});

test('rejects malformed delivery envelopes before creating a receipt', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies();
    const post = createBasecampWebhookPost(value);

    const response = await post(request(completionPayload, {
        'User-Agent': 'Not Basecamp',
    }));

    assert.equal(response.status, 401);
    assert.deepEqual(calls.claimed, []);
    assert.deepEqual(calls.provider, []);
});

test('rejects payload provenance that conflicts with the canonical account and project', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies();
    const post = createBasecampWebhookPost(value);

    const response = await post(request({
        ...completionPayload,
        recording: {
            ...completionPayload.recording,
            url: 'https://3.basecampapi.com/9999999/buckets/303/todos/77.json',
        },
    }));

    assert.equal(response.status, 403);
    assert.deepEqual(calls.provider, []);
    assert.deepEqual(calls.updated, []);
});

test('leaves a receipt retryable when provider verification is temporarily unavailable', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo() { return null; },
        },
    });
    const post = createBasecampWebhookPost(value);

    const response = await post(request(completionPayload));

    assert.equal(response.status, 503);
    assert.deepEqual(calls.processed, []);
    assert.deepEqual(calls.updated, []);
});

// ---------------------------------------------------------------------------
// Timesheet-entry deliveries are recorded as skipped. They do not write time logs.
// ---------------------------------------------------------------------------

const timesheetPayload = {
    id: 1695159999,
    kind: 'timesheet_entry_created',
    recording: {
        id: 9001,
        type: 'Timesheet::Entry',
        url: 'https://3.basecampapi.com/5338018/buckets/202/timesheet_entries/9001.json',
    },
    creator: { name: 'Abel Miranda' },
};

test('a duplicate timesheet delivery is skipped before task or provider work', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        store: {
            async claimDelivery() { return 'processed' as const; },
            async markDeliveryProcessed() { throw new Error('must not mark twice'); },
            async getTaskByTodoId() { throw new Error('task lookup must not run'); },
        },
        provider: {
            isConfigured: () => { throw new Error('provider must not run'); },
            async getTodo() { throw new Error('provider must not run'); },
        },
    });
    const post = createBasecampWebhookPost(value);

    const response = await post(request(timesheetPayload));

    assert.equal(response.status, 200);
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'duplicate' });
    assert.deepEqual(calls.provider, []);
    assert.deepEqual(calls.updated, []);
});

test('a timesheet_entry_created delivery is recorded as skipped', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies();
    const post = createBasecampWebhookPost(value);

    const response = await post(request(timesheetPayload));

    assert.equal(response.status, 200);
    assert.deepEqual(await responseBody(response), {
        ok: true,
        skipped: 'timesheet_entry_created',
    });
    assert.deepEqual(calls.processed, ['1695159999']);
});

test('a timesheet_entry_created webhook writes no time log, and todo_completed still syncs', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const timeLogWrites: string[] = [];
    const processed: Array<{ eventId: string; result: string }> = [];
    const { value, calls } = dependencies({
        store: {
            async claimDelivery(delivery: { eventId: string }) {
                calls.claimed.push(delivery.eventId);
                return 'new' as const;
            },
            async markDeliveryProcessed(eventId: string, result: string) {
                processed.push({ eventId, result });
                calls.processed.push(eventId);
            },
            async getTaskByTodoId() {
                return task;
            },
            async writeTimeLog(entryId: string) {
                timeLogWrites.push(entryId);
            },
        },
    });
    // Production wires no timesheet importer. The handler must record the
    // delivery as skipped and must not touch the ledger.
    const post = createBasecampWebhookPost(value);

    const timesheetResponse = await post(request(timesheetPayload));

    assert.equal(timesheetResponse.status, 200);
    assert.deepEqual(await responseBody(timesheetResponse), {
        ok: true,
        skipped: 'timesheet_entry_created',
    });
    assert.deepEqual(timeLogWrites, []);
    assert.deepEqual(calls.updated, []);
    assert.deepEqual(calls.provider, []);
    assert.deepEqual(processed, [{
        eventId: '1695159999',
        result: 'skipped:timesheet_entry_created',
    }]);

    const todoResponse = await post(request(completionPayload));

    assert.equal(todoResponse.status, 200);
    assert.deepEqual(await responseBody(todoResponse), {
        ok: true,
        action: 'completed',
        taskId: 'task-a',
    });
    assert.deepEqual(calls.updated, ['done']);
    assert.deepEqual(calls.provider, ['202:77']);
    assert.deepEqual(timeLogWrites, []);
    assert.deepEqual(processed, [
        { eventId: '1695159999', result: 'skipped:timesheet_entry_created' },
        { eventId: '1695159515', result: 'completed' },
    ]);
});

test('schedule and content events sync the canonical to-do without trusting the payload', async t => {
    const original = process.env;
    t.after(() => { process.env = original; });
    process.env = { ...original, BASECAMP_NULL_DUE_CLEARS_APP_DATE: 'true' };
    const { createBasecampWebhookPost } = await loadRouteModule();
    for (const kind of ['todo_rescheduled', 'todo_scheduled', 'todo_unscheduled', 'todo_changed', 'todo_description_changed']) {
        const due_on = kind === 'todo_unscheduled' ? null : '2026-12-11';
        const { value, calls } = dependencies({
            provider: {
                isConfigured: () => true,
                async getTodo() {
                    return { id: 77, completed: true, due_on, description: '<p>Updated</p>' };
                },
            },
        });
        const response = await createBasecampWebhookPost(value)(request({ ...completionPayload, kind }));
        assert.equal(response.status, 200);
        assert.equal((await responseBody(response)).action, kind === 'todo_changed' ? 'completed' : 'synced');
        assert.deepEqual(calls.synced, [[{
            due_date: due_on ? '2026-12-11T00:00:00.000Z' : null,
            description: 'Updated',
            custom_fields: { kept: true, basecamp_description_html: '<p>Updated</p>' },
        }, ['due_date', 'description'], '2026-08-24T23:00:00.000Z', completionPayload.creator.name]]);
        assert.deepEqual(calls.updated, kind === 'todo_changed' ? ['done'] : []);
    }
});

test('unchanged content produces no write or activity', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo() {
                return { id: 77, completed: false, due_on: '2026-12-07', description: '<p>Old description</p>' };
            },
        },
    });
    const post = createBasecampWebhookPost({
        ...value,
        store: {
            ...value.store,
            async getTaskByTodoId() {
                return { ...task, custom_fields: { kept: true, basecamp_description_html: 'Old description' } };
            },
        },
    });
    const response = await post(request({ ...completionPayload, kind: 'todo_description_changed' }));
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'no field change needed' });
    assert.deepEqual(calls.synced, []);
    assert.deepEqual(calls.updated, []);
});

test('a completion-only save includes the mirror without changing the date or description text', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo() {
                return { id: 77, completed: true, due_on: '2026-12-11', description: '<p>Updated</p>' };
            },
        },
    });
    const save = t.mock.method(value, 'syncTodoFields');
    const response = await createBasecampWebhookPost(value)(request(completionPayload));
    assert.equal((await responseBody(response)).action, 'completed');
    assert.deepEqual(save.mock.calls[0].arguments.slice(1), [
        { custom_fields: { kept: true, basecamp_description_html: '<p>Updated</p>' } },
        [], value.now(), completionPayload.creator.name, { status: 'done', logReopen: false },
    ]);
});

test('unscheduling preserves the app due date by default', async t => {
    const original = process.env;
    t.after(() => { process.env = original; });
    process.env = { ...original, BASECAMP_NULL_DUE_CLEARS_APP_DATE: 'TRUE' };
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo() { return { id: 77, completed: false, due_on: null, description: 'Old description' }; },
        },
    });
    const post = createBasecampWebhookPost({ ...value, store: {
        ...value.store,
        async getTaskByTodoId() { return { ...task, custom_fields: { basecamp_description_html: 'Old description' } }; },
    } });
    const response = await post(request({ ...completionPayload, kind: 'todo_unscheduled' }));
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'no field change needed' });
    assert.deepEqual(calls.synced, []);
});

const stepPayload = {
    ...completionPayload,
    kind: 'kanban_step_completed',
    recording: {
        id: 77,
        type: 'Kanban::Step',
        url: 'https://3.basecampapi.com/5338018/buckets/202/subtasks/77.json',
        parent: { id: 100, type: 'Todo' },
    },
};

const assignmentPayload = { ...completionPayload, kind: 'todo_assignment_changed' };
const memberA = '00000000-0000-4000-8000-000000000001';
const memberB = '00000000-0000-4000-8000-000000000002';

function assignmentDependencies(assigneeIds: string[], assignees?: Array<{ id: number; name?: string }>) {
    const { value, calls } = dependencies();
    const resolved: Array<[string, number[]]> = [];
    const linkedTask = { ...task, status: 'done', assigneeIds };
    return { calls, resolved, value: {
        ...value,
        store: {
            ...value.store,
            async getTaskByTodoId() { return linkedTask; },
            async markDeliveryProcessed(_eventId: string, result: string) { calls.processed.push(result); },
        },
        provider: {
            ...value.provider,
            async getTodo(projectId: string, todoId: string) {
                calls.provider.push(`${projectId}:${todoId}`);
                return { id: 77, completed: true, due_on: '2026-12-07', description: 'Old description', assignees };
            },
        },
        async resolveAssignees(organizationId: string, personIds: number[]) {
            resolved.push([organizationId, personIds]);
            return new Map([[101, memberA], [102, memberB], [103, memberB]]);
        },
    } };
}

for (const { label, before, people, after } of [
    { label: 'adds a new assignee', before: [], people: [101], after: [memberA] },
    { label: 'removes an unassigned person', before: [memberA, memberB], people: [102], after: [memberB] },
    { label: 'dedupes members in Basecamp order', before: [], people: [103, 101, 102, 101], after: [memberB, memberA] },
    { label: 'unassigns everyone', before: [memberA], people: [], after: [] },
]) {
    test(`an assignment delivery ${label} using the authenticated to-do`, async () => {
        const { createBasecampWebhookPost } = await loadRouteModule();
        const { value, calls, resolved } = assignmentDependencies(before, people.map(id => ({ id })));
        const response = await createBasecampWebhookPost(value)(request({
            ...assignmentPayload,
            recording: { ...assignmentPayload.recording, assignees: [{ id: 999 }] },
        }));
        assert.equal(response.status, 200);
        assert.deepEqual(await responseBody(response), { ok: true, action: 'assignees-synced', taskId: task.id });
        assert.deepEqual(calls.synced, [[{ assignee_ids: after }, ['assignee_ids'], value.now(), completionPayload.creator.name]]);
        assert.deepEqual(calls.updated, []);
        assert.deepEqual(calls.processed, ['assignees-synced']);
        assert.deepEqual(calls.provider, ['202:77']);
        assert.deepEqual(resolved, people.length ? [[task.organizationId, [...new Set(people)]]] : []);
    });
}

test('unknown Basecamp people are omitted and only their person ids are logged once', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const warn = t.mock.method(console, 'warn', () => {});
    const { value, calls } = assignmentDependencies([], [{ id: 999, name: 'Unknown person' }, { id: 101 }, { id: 999 }]);
    const response = await createBasecampWebhookPost(value)(request(assignmentPayload));
    assert.equal((await responseBody(response)).action, 'assignees-synced');
    assert.deepEqual(calls.synced, [[{ assignee_ids: [memberA] }, ['assignee_ids'], value.now(), completionPayload.creator.name]]);
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
        ['[Basecamp webhook] skipped assignee', 'unknown-basecamp-person', 999],
    ]);
});

test('an assignment delivery clears app assignees when all Basecamp people are unknown', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const warn = t.mock.method(console, 'warn', () => {});
    const { value, calls } = assignmentDependencies([memberA], [{ id: 999 }]);

    const response = await createBasecampWebhookPost(value)(request(assignmentPayload));

    assert.deepEqual(await responseBody(response), { ok: true, action: 'assignees-synced', taskId: task.id });
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
        ['[Basecamp webhook] skipped assignee', 'unknown-basecamp-person', 999],
    ]);
    assert.deepEqual(calls.synced, [[{ assignee_ids: [] }, ['assignee_ids'], value.now(), completionPayload.creator.name]]);
});

test('todo_changed preserves app assignees when all Basecamp people are unknown', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const warn = t.mock.method(console, 'warn', () => {});
    const { value } = assignmentDependencies([memberA], [{ id: 999 }]);
    const writer = t.mock.method(value, 'syncTodoFields');

    const response = await createBasecampWebhookPost(value)(request({ ...assignmentPayload, kind: 'todo_changed' }));

    assert.equal(response.status, 200);
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
        ['[Basecamp webhook] skipped assignee', 'unknown-basecamp-person', 999],
    ]);
    assert.equal(writer.mock.callCount(), 0);
    assert.deepEqual((await value.store.getTaskByTodoId()).assigneeIds, [memberA]);
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'no status change needed' });
});

test('other to-do events mirror nonempty assignees and retain the action for other field changes', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = assignmentDependencies([memberA], [{ id: 102 }]);
    const { getTodo } = value.provider;
    value.provider.getTodo = async (...args) => ({ ...await getTodo(...args), description: 'Updated' });
    const response = await createBasecampWebhookPost(value)(request({ ...assignmentPayload, kind: 'todo_changed' }));
    assert.deepEqual(await responseBody(response), { ok: true, action: 'synced', taskId: task.id });
    assert.deepEqual(calls.synced, [[{
        description: 'Updated', custom_fields: { kept: true, basecamp_description_html: 'Updated' }, assignee_ids: [memberB],
    }, ['description', 'assignee_ids'], value.now(), completionPayload.creator.name]]);
    assert.deepEqual(calls.processed, ['synced']);
});

for (const { label, kind, assignees, result } of [
    { label: 'an omitted list', kind: assignmentPayload.kind, assignees: undefined, result: 'no-field-change' },
    { label: 'equal sets in a different order', kind: assignmentPayload.kind, assignees: [{ id: 102 }, { id: 101 }], result: 'no-field-change' },
    { label: 'an empty list on todo_changed', kind: 'todo_changed', assignees: [], result: 'no-status-change' },
]) {
    test(`${label} produces no task write`, async t => {
        const { createBasecampWebhookPost } = await loadRouteModule();
        const { value, calls } = assignmentDependencies([memberA, memberB], assignees);
        const writer = t.mock.method(value, 'syncTodoFields');
        const response = await createBasecampWebhookPost(value)(request({ ...assignmentPayload, kind }));
        assert.equal(response.status, 200);
        assert.equal(writer.mock.callCount(), 0);
        assert.deepEqual(calls.processed, [result]);
    });
}

test('unlinked and provenance-mismatched assignment deliveries never read or resolve assignees or write tasks', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls, resolved } = assignmentDependencies([], [{ id: 101 }]);
    const writer = t.mock.method(value, 'syncTodoFields');
    const warn = t.mock.method(console, 'warn', () => {});
    const unlinked = createBasecampWebhookPost({ ...value, store: { ...value.store, async getTaskByTodoId() { return null; } } });
    const skipped = await unlinked(request(assignmentPayload));
    assert.equal(skipped.status, 200);
    assert.deepEqual(await responseBody(skipped), { ok: true, skipped: 'no linked task' });
    const mismatch = await createBasecampWebhookPost(value)(request({
        ...assignmentPayload,
        recording: { ...assignmentPayload.recording, url: assignmentPayload.recording.url.replace('/202/', '/203/') },
    }));
    assert.equal(mismatch.status, 403);
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['[Basecamp webhook] rejected delivery', 'url-or-link-mismatch']]);
    assert.deepEqual(calls.processed, ['skipped:no-linked-task']);
    assert.deepEqual(calls.provider, []);
    assert.deepEqual(resolved, []);
    assert.equal(writer.mock.callCount(), 0);
});

test('an assignment write guards the linked task snapshot and leaves conflicts retryable', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = assignmentDependencies([memberA], [{ id: 102 }]);
    const warn = t.mock.method(console, 'warn', () => {});
    const writes: Array<{ query: URLSearchParams; method?: string; body: unknown }> = [];
    const admin = createClient('https://basecamp-webhook.supabase.test', 'fixture-key', { global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.pathname, '/rest/v1/tasks');
        writes.push({ query: url.searchParams, method: init?.method, body: JSON.parse(String(init?.body)) });
        return Response.json({ code: 'PGRST116', details: 'The result contains 0 rows' }, { status: 406 });
    } } });
    const post = createBasecampWebhookPost({ ...value, syncTodoFields: createTodoSyncWriter(admin) });
    const response = await post(request(assignmentPayload));
    assert.equal(response.status, 503);
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['[Basecamp webhook] rejected delivery', 'task-write-conflict']]);
    assert.deepEqual(calls.processed, []);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].body, { assignee_ids: [memberB], last_synced_at: value.now() });
    assert.equal(writes[0].method, 'PATCH');
    assert.deepEqual(Object.fromEntries(writes[0].query), {
        id: 'eq.task-a', organization_id: 'eq.org-a', client_id: 'eq.client-a',
        basecamp_todo_id: 'eq.77', basecamp_project_id: 'eq.202', parent_task_id: 'is.null',
        last_synced_at: 'is.null', assignee_ids: `eq.{${memberA}}`, select: 'id',
    });
});

test('step assignment events distinguish explicit assignees from an omitted authenticated checklist field', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    for (const assignees of [[{ id: 102 }], [], undefined]) {
        const { value, calls } = assignmentDependencies([memberA]);
        const post = createBasecampWebhookPost({
            ...value,
            store: { ...value.store, async getTaskByTodoId() {
                return { ...await value.store.getTaskByTodoId(), parentTaskId: 'parent', basecampParentTodoId: '100' };
            } },
            provider: { ...value.provider, async readSteps(projectId, parentId) {
                assert.deepEqual([projectId, parentId], ['202', '100']);
                return { ok: true, steps: mergeBasecampTodoSteps([[
                    { id: 77, title: task.title, completed: true, due_on: '2026-12-07', parent: { id: 100 }, assignees },
                ]]) };
            } },
        });
        const response = await post(request({ ...stepPayload, kind: 'kanban_step_assignees_changed' }));
        assert.equal(response.status, 200);
        assert.deepEqual(calls.provider, []);
        assert.deepEqual(calls.processed, [assignees ? 'assignees-synced' : 'no-field-change']);
        assert.deepEqual(calls.synced, assignees ? [[
            { assignee_ids: assignees.length ? [memberB] : [] }, ['assignee_ids'], value.now(), completionPayload.creator.name,
        ]] : []);
    }
});

function stepDependencies({ title = task.title, completed = true } = {}) {
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo() { assert.fail('do not request a step as a to-do'); },
            async readSteps(projectId: string, parentId: string) {
                assert.deepEqual([projectId, parentId], ['202', '100']);
                calls.provider.push(`${projectId}:${parentId}`);
                return { ok: true, steps: [{ id: 77, title, parentTodoId: 100, due_on: '2026-12-11', completed }] };
            },
        },
    });
    return { calls, value: { ...value, store: {
        ...value.store,
        async getTaskByTodoId() { return { ...task, parentTaskId: 'parent', basecampParentTodoId: '100' }; },
    } } };
}

test('kanban_step_completed with a bucket subtasks URL marks the linked child task done', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = stepDependencies();
    const response = await createBasecampWebhookPost(value)(request(stepPayload));
    assert.equal((await responseBody(response)).action, 'completed');
    assert.deepEqual(calls.synced, [[{
        due_date: '2026-12-11T00:00:00.000Z',
    }, ['due_date'], '2026-08-24T23:00:00.000Z', completionPayload.creator.name]]);
    assert.deepEqual(calls.updated, ['done']);
    assert.deepEqual(calls.processed, [String(stepPayload.id)]);
});

test('kanban_step_title_changed syncs the authenticated checklist title to the linked child', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = stepDependencies({ title: ' Remote title ', completed: false });
    const response = await createBasecampWebhookPost(value)(request({
        ...stepPayload,
        kind: 'kanban_step_title_changed',
        recording: { ...stepPayload.recording, title: 'Unverified title' },
    }));
    assert.equal((await responseBody(response)).action, 'synced');
    assert.deepEqual(calls.synced, [[{
        due_date: '2026-12-11T00:00:00.000Z', title: 'Remote title',
    }, ['due_date', 'title'], value.now(), completionPayload.creator.name]]);
    assert.deepEqual(calls.updated, []);
});

test('wrong-account and wrong-project step URLs are rejected before checklist reads', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = stepDependencies();
    const warn = t.mock.method(console, 'warn', () => {});
    const post = createBasecampWebhookPost(value);
    for (const url of [
        stepPayload.recording.url.replace('/5338018/', '/999/'),
        stepPayload.recording.url.replace('/202/', '/999/'),
    ]) {
        assert.equal((await post(request({ ...stepPayload, recording: { ...stepPayload.recording, url } }))).status, 403);
    }
    assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
        ['[Basecamp webhook] rejected delivery', 'url-or-link-mismatch'],
        ['[Basecamp webhook] rejected delivery', 'url-or-link-mismatch'],
    ]);
    assert.deepEqual(calls.provider, []);
    assert.deepEqual(calls.processed, []);
});

test('older step URLs still verify through the linked parent checklist', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const post = createBasecampWebhookPost(stepDependencies().value);
    for (const path of ['/5338018/subtasks/77.json', '/5338018/buckets/202/recordings/77.json']) {
        const response = await post(request({
            ...stepPayload, recording: { ...stepPayload.recording, url: `https://3.basecampapi.com${path}` },
        }));
        assert.equal((await responseBody(response)).action, 'completed');
    }
});

test('a regular to-do keeps its app title even when its other fields sync', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies();
    const post = createBasecampWebhookPost({
        ...value,
        provider: {
            ...value.provider,
            async getTodo() {
                return { id: 77, completed: true, title: 'Remote title', due_on: '2026-12-11', description: 'Old description' };
            },
        },
    });
    const response = await post(request({ ...completionPayload, kind: 'todo_changed' }));
    assert.equal((await responseBody(response)).action, 'completed');
    assert.deepEqual(calls.synced, [[{
        due_date: '2026-12-11T00:00:00.000Z',
        custom_fields: { kept: true, basecamp_description_html: 'Old description' },
    }, ['due_date'], value.now(), completionPayload.creator.name]]);
});

test('a canonical to-do delivery still works for a legacy child linked to a flat to-do', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies();
    const post = createBasecampWebhookPost({ ...value, store: {
        ...value.store,
        async getTaskByTodoId() { return { ...task, parentTaskId: 'parent', basecampParentTodoId: '100' }; },
    } });
    const response = await post(request(completionPayload));
    assert.equal((await responseBody(response)).action, 'completed');
    assert.deepEqual(calls.provider, ['202:77']);
});

const commentPayload = {
    ...completionPayload,
    kind: 'comment_created',
    recording: {
        id: 99,
        type: 'Comment',
        url: 'https://3.basecampapi.com/5338018/buckets/202/comments/99.json',
        parent: { type: 'Todo', id: 77 },
        content: 'Unverified text',
    },
};

const basecampComment = {
    id: '99',
    parentId: '77',
    content: '<div>Review <strong>this</strong> &amp; reply.<br>Thanks!</div>',
    creatorName: 'River Stone',
    createdAt: '2026-12-11T06:29:00Z',
};

type CommentInsert = Parameters<WebhookDependencies['commentStore']['insert']>[0];

function commentDependencies() {
    const { value } = dependencies();
    const processed = new Map<string, string>();
    const comments = new Map<string, CommentInsert & { id: string; updatedAt?: string }>();
    const timeLogCommentIds = new Set<string>();
    const wired: WebhookDependencies = {
        ...value,
        store: {
            async claimDelivery({ eventId }) { return processed.has(eventId) ? 'processed' : 'new'; },
            async markDeliveryProcessed(eventId, result) { processed.set(eventId, result); },
            async getTaskByTodoId(todoId) { return todoId === task.basecampTodoId ? task : null; },
        },
        provider: {
            ...value.provider,
            async readComment(projectId, commentId) {
                assert.deepEqual([projectId, commentId], ['202', '99']);
                return { ok: true, comment: basecampComment };
            },
        },
        commentStore: {
            async isTimeLogComment(commentId) { return timeLogCommentIds.has(commentId); },
            async findByBasecampId(commentId) { return comments.get(commentId) ?? null; },
            async insert(comment) {
                assert.ok(!comments.has(comment.basecampCommentId), 'duplicate insert attempted');
                comments.set(comment.basecampCommentId, { ...comment, id: 'comment-a' });
                return true;
            },
            async updateBody(linkedTask, id, commentId, body, updatedAt) {
                assert.deepEqual(linkedTask, task);
                const existing = comments.get(commentId);
                assert.ok(existing);
                assert.equal(id, existing.id);
                comments.set(commentId, { ...existing, body, updatedAt });
                return true;
            },
        },
        syncTodoFields: async () => assert.fail('comments do not mutate tasks'),
    };
    return { wired, processed, comments, timeLogCommentIds };
}

test('comment_created imports authenticated plain text once across duplicate deliveries and comment IDs', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { wired, processed, comments } = commentDependencies();
    const post = createBasecampWebhookPost(wired);
    const response = await post(request(commentPayload));
    assert.deepEqual(await responseBody(response), { ok: true, action: 'comment-imported', taskId: task.id });
    assert.equal(processed.get(String(commentPayload.id)), 'comment-imported');
    assert.deepEqual([...comments.values()], [{
        id: 'comment-a',
        taskId: task.id,
        organizationId: task.organizationId,
        authorName: 'River Stone',
        body: 'Review this & reply.\nThanks!',
        basecampCommentId: '99',
        createdAt: basecampComment.createdAt,
    }]);
    assert.deepEqual(await responseBody(await post(request(commentPayload))), { ok: true, skipped: 'duplicate' });
    const retry = { ...commentPayload, id: commentPayload.id + 1 };
    assert.deepEqual(await responseBody(await post(request(retry))), { ok: true, skipped: 'duplicate-comment' });
    assert.equal(processed.get(String(retry.id)), 'skipped:duplicate-comment');
    assert.equal(comments.size, 1);
});

test('a comment echoed from a time log is skipped', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { wired, processed, comments, timeLogCommentIds } = commentDependencies();
    timeLogCommentIds.add('99');
    const response = await createBasecampWebhookPost(wired)(request(commentPayload));
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'comment-echo' });
    assert.equal(processed.get(String(commentPayload.id)), 'skipped:comment-echo');
    assert.equal(comments.size, 0);
});

test('a verified comment with a different parent or recording ID is rejected', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { wired, processed, comments } = commentDependencies();
    for (const changed of [{ parentId: '123' }, { id: '123' }]) {
        wired.provider.readComment = async () => ({ ok: true, comment: { ...basecampComment, ...changed } });
        assert.equal((await createBasecampWebhookPost(wired)(request(commentPayload))).status, 403);
    }
    assert.equal(processed.size, 0);
    assert.equal(comments.size, 0);
});

test('comments on unlinked to-dos are skipped before fetching the comment', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { wired, processed } = commentDependencies();
    const read = t.mock.method(wired.provider, 'readComment');
    const response = await createBasecampWebhookPost(wired)(request({
        ...commentPayload,
        recording: { ...commentPayload.recording, parent: { id: 123 } },
    }));
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'no linked task' });
    assert.equal(processed.get(String(commentPayload.id)), 'skipped:no-linked-task');
    assert.equal(read.mock.callCount(), 0);
});

test('comment_content_changed updates the existing body or imports a missed creation', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    for (const alreadyImported of [true, false]) {
        const { wired, processed, comments } = commentDependencies();
        const post = createBasecampWebhookPost(wired);
        if (alreadyImported) assert.equal((await post(request(commentPayload))).status, 200);
        wired.provider.readComment = async () => ({
            ok: true,
            comment: { ...basecampComment, content: '<p>Edited &amp; ready</p>' },
        });
        const event = { ...commentPayload, id: commentPayload.id + 1, kind: 'comment_content_changed' };
        const response = await post(request(event));
        assert.deepEqual(await responseBody(response), { ok: true, action: 'comment-updated', taskId: task.id });
        assert.equal(processed.get(String(event.id)), 'comment-updated');
        assert.equal(comments.size, 1);
        assert.equal(comments.get('99')?.body, 'Edited & ready');
        assert.equal(comments.get('99')?.createdAt, basecampComment.createdAt);
        assert.equal(comments.get('99')?.updatedAt, alreadyImported ? wired.now() : undefined);
    }
});

test('comments that normalize to empty text are skipped', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { wired, comments, processed } = commentDependencies();
    wired.provider.readComment = async () => ({ ok: true, comment: { ...basecampComment, content: '<p>&nbsp;<br></p>' } });
    const response = await createBasecampWebhookPost(wired)(request(commentPayload));
    assert.deepEqual(await responseBody(response), { ok: true, skipped: 'empty-comment' });
    assert.equal(processed.get(String(commentPayload.id)), 'skipped:empty-comment');
    assert.equal(comments.size, 0);
});

test('a noncanonical comment URL cannot trigger a provider read or a write', async t => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { wired, comments, processed } = commentDependencies();
    const read = t.mock.method(wired.provider, 'readComment');
    const response = await createBasecampWebhookPost(wired)(request({
        ...commentPayload,
        recording: { ...commentPayload.recording, url: commentPayload.recording.url.replace('/202/', '/999/') },
    }));
    assert.equal(response.status, 403);
    assert.equal(read.mock.callCount(), 0);
    assert.equal(processed.size, 0);
    assert.equal(comments.size, 0);
});

test('provider failures leave the comment delivery available for retry', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { wired, comments, processed } = commentDependencies();
    wired.provider.readComment = async () => ({ ok: false, status: 429 });
    assert.equal((await createBasecampWebhookPost(wired)(request(commentPayload))).status, 503);
    assert.equal(processed.size, 0);
    assert.equal(comments.size, 0);
});

test('the live webhook maps authenticated comments to task_comments and handles insert conflicts', async t => {
    const original = process.env;
    t.after(() => { process.env = original; });
    process.env = {
        ...original,
        BASECAMP_ACCOUNT_ID: '5338018',
        BASECAMP_ACCESS_TOKEN: 'fixture-access-token',
        NEXT_PUBLIC_SUPABASE_URL: 'https://webhook.supabase.test',
        SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
    };
    const rows: Record<string, unknown>[] = [];
    const results: string[] = [];
    let insertConflict = false;
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.origin === 'https://3.basecampapi.com') {
            assert.equal(url.href, commentPayload.recording.url);
            assert.ok(init?.signal instanceof AbortSignal);
            assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-access-token');
            return Response.json({
                id: 99, parent: { id: 77 }, content: basecampComment.content, created_at: basecampComment.createdAt,
            });
        }
        assert.equal(url.origin, 'https://webhook.supabase.test');
        const method = init?.method;
        if (url.pathname === '/rest/v1/basecamp_webhook_deliveries') {
            if (method === 'POST') return new Response(null, { status: 201 });
            assert.equal(method, 'PATCH');
            results.push(JSON.parse(String(init?.body)).result);
            return new Response(null, { status: 204 });
        }
        if (url.pathname === '/rest/v1/tasks') {
            assert.equal(url.searchParams.get('basecamp_todo_id'), 'eq.77');
            return Response.json([{
                id: task.id, organization_id: task.organizationId, client_id: task.clientId, title: task.title,
                basecamp_todo_id: 77, basecamp_project_id: 202, parent_task_id: null,
            }]);
        }
        assert.ok(['/rest/v1/time_logs', '/rest/v1/task_comments'].includes(url.pathname));
        if (method === 'GET') {
            assert.equal(url.searchParams.get('basecamp_comment_id'), 'eq.99');
            return Response.json([]);
        }
        assert.equal(url.pathname, '/rest/v1/task_comments');
        assert.equal(method, 'POST');
        if (insertConflict) return Response.json({ code: '23505' }, { status: 409 });
        rows.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 201 });
    });

    const { POST } = await import('../../app/api/integrations/basecamp/webhook/route');
    assert.equal((await POST(request(commentPayload))).status, 200);
    insertConflict = true;
    const conflict = await POST(request({ ...commentPayload, id: commentPayload.id + 1 }));
    assert.deepEqual(await responseBody(conflict), { ok: true, skipped: 'duplicate-comment' });
    assert.deepEqual(results, ['comment-imported', 'skipped:duplicate-comment']);
    assert.deepEqual(rows, [{
        organization_id: task.organizationId,
        task_id: task.id,
        author_id: null,
        author_name: 'Basecamp',
        body: 'Review this & reply.\nThanks!',
        mentions: [],
        basecamp_comment_id: '99',
        created_at: basecampComment.createdAt,
    }]);
});
