import assert from 'node:assert/strict';
import test from 'node:test';
import { GET as cron } from '@/app/api/cron/whatconverts-sync/route';
import { createWhatConvertsHandlers, handleWhatConvertsCron } from './routes';
import { MigrationMissingError, type WhatConvertsStore } from './store';

const org = '11111111-1111-4111-8111-111111111111';
const scope = { organizationId: org, clientId: 'canonical' };
const input = { account_id: 1, profile_id: 2, host_aliases: ['WWW.Ad.example.com', 'ad.example.com'] };
const ctx = { params: Promise.resolve({ id: 'requested' }) };
const request = (method: string, body?: unknown) => new Request('https://app.test/api/clients/requested/whatconverts', {
    method, body: JSON.stringify(body),
});
const env = { WHATCONVERTS_ORG_ID: org, WHATCONVERTS_SYNC_ENABLED: 'true',
    WHATCONVERTS_API_TOKEN: 'fixture', WHATCONVERTS_API_SECRET: 'placeholder' } as NodeJS.ProcessEnv;

function setup() {
    const calls: unknown[] = [];
    const store = {
        async get(s) { calls.push(s); return null; },
        async save(s, mapping) { calls.push([s, mapping]); return { ...s, ...mapping }; },
        async remove(s) { calls.push(s); },
    } as WhatConvertsStore;
    const auth = async (id: string) => {
        assert.equal(id, 'requested');
        return { ok: true as const, ...scope };
    };
    const deps = { env, member: auth, manager: auth, store: () => store, fetchImpl: async () => Response.json({ total_pages: 0 }) };
    return { deps, calls, store, handlers: createWhatConvertsHandlers(deps) };
}

test('GET needs membership, all writes including manual sync need integration-manager permission', async () => {
    const { deps, calls } = setup();
    const handlers = createWhatConvertsHandlers({
        ...deps, member: async () => ({ ok: false, error: 'Unauthorized', status: 401 }),
        manager: async () => ({ ok: false, error: 'Forbidden', status: 403 }),
    });
    assert.equal((await handlers.GET(request('GET'), ctx)).status, 401);
    for (const method of ['PUT', 'DELETE', 'POST'] as const) {
        assert.equal((await handlers[method](request(method), ctx)).status, 403);
    }
    assert.deepEqual(calls, []);
});

test('canonical org and client are taken only from auth, aliases normalized, foreign agency blocked', async () => {
    const { deps, handlers, calls } = setup();
    assert.equal((await handlers.GET(request('GET'), ctx)).status, 200);
    assert.equal((await handlers.PUT(request('PUT', input), ctx)).status, 200);
    assert.equal((await handlers.DELETE(request('DELETE'), ctx)).status, 200);
    assert.equal((await handlers.POST(request('POST'), ctx)).status, 404);
    assert.deepEqual(calls, [scope, [scope, { accountId: 1, profileId: 2, hostAliases: ['ad.example.com'] }], scope, scope]);
    const other = createWhatConvertsHandlers({ ...deps, manager: async () => ({ ok: true, ...scope, organizationId: 'other' }) });
    assert.equal((await other.PUT(request('PUT', input), ctx)).status, 403);
    assert.equal((await other.POST(request('POST'), ctx)).status, 403);
    assert.equal(calls.length, 4);
});

test('invalid mappings, scope overrides, partial or impossible backfills never reach storage', async () => {
    const { handlers, calls } = setup();
    for (const patch of [{ account_id: 0 }, { profile_id: 2.4 }, { profile_id: '3' }, { organization_id: 'other' },
        { host_aliases: ['https://evil.test'] }, { host_aliases: ['api.leadconnectorhq.com'] }, { host_aliases: ['*.example.com'] }]) {
        assert.equal((await handlers.PUT(request('PUT', { ...input, ...patch }), ctx)).status, 400);
    }
    for (const body of [null, [], { startDateIso: '2025-01-01' }, { client_id: 'x' },
        { startDateIso: '2025-02-30T00:00:00Z', endDateIso: '2025-03-05T00:00:00Z' },
        { startDateIso: '2025-02-01T00:00:00Z', endDateIso: '2025-01-01T00:00:00Z' }]) {
        assert.equal((await handlers.POST(request('POST', body), ctx)).status, 400);
    }
    assert.deepEqual(calls, []);
});

test('manual sync uses mapped profile, honors optional UTC window and sanitizes upstream failures', async () => {
    const { deps, store } = setup();
    store.get = async () => ({ ...scope, accountId: 1, profileId: 2, hostAliases: [], syncStatus: 'never_synced',
        lastError: null, lastSyncedAt: null, syncedRanges: [], updatedAt: '2025-01-01T00:00:00Z' });
    store.domain = async () => 'example.com';
    store.finish = async () => {};
    const window = { startDateIso: '2025-01-01T00:00:00Z', endDateIso: '2025-02-01T00:00:00Z' };
    const handlers = createWhatConvertsHandlers({ ...deps, fetchImpl: async url => {
        const params = new URL(String(url)).searchParams;
        assert.equal(params.get('profile_id'), '2');
        assert.equal(params.get('start_date'), window.startDateIso);
        return new Response('private', { status: 410 });
    } });
    const response = await handlers.POST(request('POST', window), ctx);
    assert.equal(response.status, 410);
    assert.doesNotMatch(await response.text(), /private|upserted/);
});

test('missing migration gives a clear 503', async () => {
    const { handlers, store } = setup();
    store.get = async () => { throw new MigrationMissingError(); };
    const response = await handlers.GET(request('GET'), ctx);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /migration 190/);
});

test('cron rejects missing authorization and stays inert without exact flag, organization and configuration', async t => {
    const original = process.env;
    process.env = Object.assign(Object.create(original), { CRON_SECRET: undefined });
    t.after(() => { process.env = original; });
    assert.equal((await cron(request('GET'))).status, 401);
    for (const patch of [{ WHATCONVERTS_SYNC_ENABLED: 'TRUE' }, { WHATCONVERTS_ORG_ID: '' }, { WHATCONVERTS_API_TOKEN: '' }]) {
        const response = await handleWhatConvertsCron({ env: { ...env, ...patch }, store: () => assert.fail() });
        assert.deepEqual(await response.json(), { skipped: true });
    }
});

test('GET exposes manager permission while keeping mappings readable for other members', async () => {
    const { deps } = setup();
    for (const allowed of [true, false]) {
        const handlers = createWhatConvertsHandlers({ ...deps, manager: allowed ? deps.manager :
            async () => ({ ok: false, status: 403, error: 'Forbidden' }) });
        const response = await handlers.GET(request('GET'), ctx);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { profile: null, canManageIntegrations: allowed });
    }
});
