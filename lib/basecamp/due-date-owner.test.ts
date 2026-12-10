import assert from 'node:assert/strict';
import test from 'node:test';
import { basecampDueDateOwner } from './due-date-owner';
import { createPlanBasecampProvider } from './plan-push-provider';

test('missing or invalid ownership defaults to app', () => {
    for (const value of ['', 'invalid', 'app']) assert.equal(basecampDueDateOwner(value), 'app');
    assert.equal(basecampDueDateOwner('basecamp_after_create'), 'basecamp_after_create');
});

test('full plan updates preserve the provider date and description, and creations use the app date', async t => {
    const original = process.env;
    t.after(() => { process.env = original; });
    process.env = {
        ...original, BASECAMP_ACCOUNT_ID: '100', BASECAMP_ACCESS_TOKEN: 'fixture',
        BASECAMP_DUE_DATE_OWNER: 'basecamp_after_create',
    };
    const calls: Array<[string, Record<string, unknown> | null]> = [];
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
        const method = init.method ?? 'GET';
        calls.push([method, init.body ? JSON.parse(String(init.body)) : null]);
        return Response.json({ id: 77, due_on: '2026-12-11', description: '<p>Latest in Basecamp</p>' });
    });
    const provider = createPlanBasecampProvider();
    const input = {
        projectId: '202', todoId: '77', todolistId: '44', title: 'Review', description: 'App',
        dueDate: '2026-12-07', assigneePersonIds: [], completionSubscriberPersonIds: [],
    };
    assert.equal((await provider.updateTodo(input)).ok, true);
    assert.equal((await provider.createTodo(input)).ok, true);
    delete process.env.BASECAMP_DUE_DATE_OWNER;
    assert.equal(basecampDueDateOwner(), 'app');
    assert.equal((await provider.updateTodo(input)).ok, true);
    assert.deepEqual(calls.map(([method, body]) => [method, body?.due_on, body?.description]), [
        ['GET', undefined, undefined],
        ['PATCH', '2026-12-11', '<p>Latest in Basecamp</p>'],
        ['POST', '2026-12-07', 'App'],
        ['GET', undefined, undefined],
        ['PATCH', '2026-12-07', '<p>Latest in Basecamp</p>'],
    ]);
});
