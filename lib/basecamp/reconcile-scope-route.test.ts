import assert from 'node:assert/strict';
import test from 'node:test';
import { createBasecampReconcileScopePost } from './reconcile-scope-route';

const organizationId = '00000000-0000-4000-8000-0000000000a0';
const taskIds = ['00000000-0000-4000-8000-0000000000a1'];
const body = { organizationId, taskIds };
const request = (value: object, headers?: HeadersInit) => new Request(
    'https://app.test/api/integrations/basecamp/reconcile-scope',
    { method: 'POST', body: JSON.stringify(value), headers },
);
const admin = async (id: unknown) => {
    assert.equal(id, organizationId);
    return { ok: true as const, organizationId, organizationName: 'Org', role: 'admin' as const, userId: 'user', actorName: 'Admin' };
};
const unexpected = () => assert.fail('must reject the request before starting a reconcile');

test('bot credentials and absent or insufficient sessions cannot start scoped reconcile', async () => {
    const blocked = createBasecampReconcileScopePost({
        authorize: unexpected, isConfigured: unexpected, reconcile: unexpected,
    });
    assert.equal((await blocked(request(body, { authorization: 'Bearer seo_bot_fixture' }))).status, 403);
    for (const status of [401, 403] as const) {
        const post = createBasecampReconcileScopePost({
            authorize: async () => ({ ok: false, status, error: 'Denied' }),
            isConfigured: unexpected,
            reconcile: unexpected,
        });
        assert.equal((await post(request(body))).status, status);
    }
});

test('only the combination of dryRun false and apply true enables writes', async () => {
    const counts = { checked: 1, updated: 0, planned: 0, missing: 0, failed: 0, conflicted: 0, remaining: 0, rateLimited: false };
    const calls: boolean[] = [];
    const post = createBasecampReconcileScopePost({
        authorize: admin,
        isConfigured: () => true,
        reconcile: async (input) => {
            assert.deepEqual(input.taskIds, taskIds);
            assert.equal(input.organizationId, organizationId);
            calls.push(input.dryRun);
            return { counts, plan: [] };
        },
    });
    for (const flags of [{}, { apply: true }, { dryRun: false }, { dryRun: false, apply: 'true' }, { dryRun: true, apply: true }]) {
        const response = await post(request({ ...body, ...flags }));
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { mode: 'preview', counts, plan: [] });
    }
    const response = await post(request({ ...body, dryRun: false, apply: true }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { mode: 'apply', counts, plan: [] });
    assert.deepEqual(calls, [true, true, true, true, true, false]);
});

test('scoped reconcile requires a bounded UUID list and a configured provider', async () => {
    const post = createBasecampReconcileScopePost({
        authorize: admin, isConfigured: () => false, reconcile: unexpected,
    });
    for (const ids of [undefined, [], ['not-a-uuid'], Array(51).fill(taskIds[0])]) {
        assert.equal((await post(request({ organizationId, taskIds: ids, dryRun: false, apply: true }))).status, 400);
    }
    assert.equal((await post(request(body))).status, 503);
});

test('scoped reconcile returns the refused IDs in a 400 response', async () => {
    const post = createBasecampReconcileScopePost({
        authorize: admin,
        isConfigured: () => true,
        reconcile: async () => ({ error: 'Invalid scope', taskIds }),
    });
    const response = await post(request(body));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Invalid scope', taskIds });
});
