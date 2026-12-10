import assert from 'node:assert/strict';
import test from 'node:test';
import 'next/dist/server/node-environment-baseline';
import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import { createRequestStoreForAPI } from 'next/dist/server/async-storage/request-store';
import { NextRequest } from 'next/server';
import { POST } from '../../app/api/integrations/google/configure/route';

const clientId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const organizationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const route = '/api/integrations/google/configure';

test('Google configure runs auto-tick only after an allowlisted save, and tolerates auto-tick failure', async t => {
    const env: Record<string, string> = {
        NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.example.test',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
        SUPABASE_SERVICE_ROLE_KEY: 'test-admin-key',
        GUIDED_SETUP_ENABLED: 'false',
        GUIDED_SETUP_CLIENT_IDS: clientId,
    };
    const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
    t.after(() => {
        for (const [key, value] of previous) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    Object.assign(process.env, env);

    const phases: string[] = [];
    const unexpected: string[] = [];
    let saveFails = false;
    t.mock.method(console, 'error', () => {});
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const table = url.pathname.split('/').at(-1);
        if (table === 'user') return Response.json({ id: userId, email: 'test@example.test' });
        if (table === 'clients') return Response.json([{ id: clientId, organization_id: organizationId }]);
        if (table === 'organization_members') return Response.json([{ role: 'owner' }]);
        if (table === 'client_integrations' && init?.method === 'PATCH') {
            phases.push('save');
            const update = JSON.parse(String(init.body));
            assert.equal(update.credentials.property_id, '123');
            assert.equal(update.sync_status, 'active');
            return saveFails ? Response.json({ message: 'Save failed' }, { status: 400 }) : new Response(null, { status: 204 });
        }
        if (table === 'client_integrations') {
            if (url.searchParams.has('organization_id')) {
                phases.push('auto-tick integrations');
                return Response.json([]);
            }
            return Response.json([{ credentials: {}, sync_status: 'pending_setup' }]);
        }
        if (table === 'marketing_plan_items') {
            phases.push('auto-tick plan');
            return Response.json({ message: 'Plan unavailable' }, { status: 403 });
        }
        if (table === 'client_activity_log' && init?.method === 'POST') {
            phases.push('configure audit');
            return new Response(null, { status: 201 });
        }
        unexpected.push(url.pathname);
        return new Response(null, { status: 400 });
    });

    const configure = () => {
        const request = new NextRequest(`https://example.test${route}`, {
            method: 'POST',
            body: JSON.stringify({ clientId, ga4PropertyId: '123' }),
        });
        request.cookies.set('sb-supabase-auth-token', JSON.stringify({
            access_token: 'test-token', refresh_token: 'test-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600,
        }));
        const requestStore = createRequestStoreForAPI(
            request, request.nextUrl, { tags: [], expirationsByCacheKind: new Map() }, undefined, undefined,
        );
        return workAsyncStorage.run({ route } as Parameters<typeof workAsyncStorage.run>[0], () =>
            workUnitAsyncStorage.run(requestStore, () => POST(request)),
        );
    };

    for (const [enabled, allowed] of [['false', clientId], ['true', organizationId]]) {
        Object.assign(process.env, { GUIDED_SETUP_ENABLED: enabled, GUIDED_SETUP_CLIENT_IDS: allowed });
        const response = await configure();
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { success: true });
        assert.deepEqual(phases.splice(0), ['save', 'configure audit']);
    }

    process.env.GUIDED_SETUP_CLIENT_IDS = clientId;
    const response = await configure();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
    assert.deepEqual(phases.splice(0), ['save', 'configure audit', 'auto-tick integrations', 'auto-tick plan']);

    saveFails = true;
    assert.equal((await configure()).status, 500);
    assert.deepEqual(phases, ['save']);
    assert.deepEqual(unexpected, []);
});
