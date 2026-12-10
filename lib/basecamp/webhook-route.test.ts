import { test } from 'node:test';
import assert from 'node:assert/strict';

type RouteModule = typeof import('./webhook-route.ts');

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
            async getTodo(projectId: string, todoId: string) {
                calls.provider.push(`${projectId}:${todoId}`);
                return { id: 77, completed: true };
            },
        },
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

test('a step delivery verifies the step in its linked parent checklist and syncs only date and completion', async () => {
    const { createBasecampWebhookPost } = await loadRouteModule();
    const { value, calls } = dependencies({
        provider: {
            isConfigured: () => true,
            async getTodo() { assert.fail('do not request a step as a to-do'); },
            async readSteps(projectId: string, parentId: string) {
                assert.deepEqual([projectId, parentId], ['202', '100']);
                return { ok: true, steps: [{ id: 77, title: 'Remote title', parentTodoId: 100, due_on: '2026-12-11', completed: true }] };
            },
        },
    });
    const post = createBasecampWebhookPost({ ...value, store: {
        ...value.store,
        async getTaskByTodoId() { return { ...task, parentTaskId: 'parent', basecampParentTodoId: '100' }; },
    } });
    const body = {
        ...completionPayload,
        kind: 'step_changed',
        recording: { id: 77, type: 'Kanban::Step', url: 'https://3.basecampapi.com/5338018/subtasks/77.json' },
    };
    assert.equal((await post(request({ ...body, recording: { ...body.recording, url: body.recording.url.replace('/5338018/', '/999/') } }))).status, 403);
    const response = await post(request(body));
    assert.equal((await responseBody(response)).action, 'completed');
    assert.deepEqual(calls.synced, [[{
        due_date: '2026-12-11T00:00:00.000Z',
    }, ['due_date'], '2026-08-24T23:00:00.000Z', completionPayload.creator.name]]);
    assert.deepEqual(calls.updated, ['done']);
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
