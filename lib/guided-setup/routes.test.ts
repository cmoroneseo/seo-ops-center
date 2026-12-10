import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { GET } from '../../app/api/clients/[id]/guided-setup/route.ts';
import { middleware } from '../../middleware.ts';
import { guidedSetupEnabledForClient } from './flags.ts';
import { createGuidedSetupHandlers } from './handlers.ts';
import { loadGuidedSetup } from './server.ts';

const id = 'abcdef01-2345-4678-9abc-def012345678';
const organizationId = '22222222-2222-4222-8222-222222222222';
const context = { params: Promise.resolve({ id }) };
const request = new NextRequest(`https://example.test/api/clients/${id}/guided-setup`);

test('disabled and excluded clients get empty 404s before auth or data loading', async t => {
    const unexpected = () => assert.fail('Unexpected auth or storage call');
    t.mock.method(globalThis, 'fetch', unexpected);
    const originalEnabled = process.env.GUIDED_SETUP_ENABLED;
    const originalClientIds = process.env.GUIDED_SETUP_CLIENT_IDS;
    t.after(() => {
        if (originalEnabled === undefined) delete process.env.GUIDED_SETUP_ENABLED;
        else process.env.GUIDED_SETUP_ENABLED = originalEnabled;
        if (originalClientIds === undefined) delete process.env.GUIDED_SETUP_CLIENT_IDS;
        else process.env.GUIDED_SETUP_CLIENT_IDS = originalClientIds;
    });
    for (const env of [
        { GUIDED_SETUP_ENABLED: 'false', GUIDED_SETUP_CLIENT_IDS: id },
        { GUIDED_SETUP_ENABLED: 'true', GUIDED_SETUP_CLIENT_IDS: organizationId },
    ]) {
        Object.assign(process.env, env);
        const { GET: get } = createGuidedSetupHandlers({
            enabledForClient: clientId => guidedSetupEnabledForClient(clientId, env),
            authorize: unexpected,
            load: unexpected,
        });
        for (const response of [
            await get(request, context),
            await GET(request, context),
            await middleware(request),
            await middleware(new NextRequest(`https://example.test/workspace/${id}/setup`)),
        ]) {
            assert.equal(response.status, 404);
            assert.equal(await response.text(), '');
        }
    }
});

test('an allowlisted client still requires organization membership', async () => {
    const { GET: get } = createGuidedSetupHandlers({
        enabledForClient: () => true,
        authorize: async () => ({ ok: false, status: 403, error: 'Forbidden' }),
        load: () => assert.fail('Loaded data before authorization'),
    });
    assert.equal((await get(request, context)).status, 403);
});

test('an allowlisted member gets scoped progress with only public Google status', async () => {
    const calls: { url: URL; method: string | undefined }[] = [];
    const admin = createClient('https://supabase.example.test', 'test-key', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
            fetch: async (input, init) => {
                const url = new URL(String(input));
                calls.push({ url, method: init?.method });
                if (init?.method === 'PATCH') {
                    assert.ok(url.pathname.endsWith('/marketing_plan_items'));
                    assert.equal(url.searchParams.get('status'), 'eq.todo');
                    assert.equal(url.searchParams.get('task_id'), 'is.null');
                    assert.equal(JSON.parse(String(init.body)).status, 'done');
                    return Response.json([{ title: 'Connect Google Analytics 4', updated_at: '2026-12-10T12:00:00+00:00' }]);
                }
                if (init?.method === 'POST') {
                    assert.ok(url.pathname.endsWith('/client_activity_log'));
                    const event = JSON.parse(String(init.body));
                    assert.equal(event.organization_id, organizationId);
                    assert.equal(event.client_id, id);
                    assert.equal(event.event_type, 'setup.plan_item_auto_ticked');
                    return new Response(null, { status: 201 });
                }
                assert.equal(init?.method, 'GET');
                if (url.pathname.endsWith('/client_integrations')) {
                    return Response.json([
                        { service: 'gsc', sync_status: 'active', credentials: { site_url: 'sc-domain:example.com', access_token: 'private-token' } },
                        { service: 'ga4', sync_status: 'active', credentials: { property_id: 'private-property-id' } },
                    ]);
                }
                if (url.pathname.endsWith('/marketing_plan_items')) {
                    return Response.json([{
                        id: '33333333-3333-4333-8333-333333333333', title: 'Connect Google Analytics 4',
                        template_key: null, task_id: null, status: 'todo', updated_at: '2026-12-09T12:00:00+00:00',
                    }]);
                }
                assert.ok(url.pathname.endsWith('/clients'));
                return Response.json([{ custom_fields: { topical_map_profile: { keywords: ['roof repair'], rivals: ['example.com'] } } }]);
            },
        },
    });
    const { GET: get } = createGuidedSetupHandlers({
        enabledForClient: clientId => guidedSetupEnabledForClient(clientId, {
            GUIDED_SETUP_ENABLED: 'true',
            GUIDED_SETUP_CLIENT_IDS: id,
        }),
        authorize: async clientId => ({ ok: true, clientId, organizationId }),
        load: scope => loadGuidedSetup(scope, admin),
    });
    const response = await get(request, context);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ['enabled', 'googleAccess', 'progress', 'steps']);
    assert.equal(body.enabled, true);
    assert.deepEqual(body.googleAccess, { gsc: 'connected', ga4: 'connected', gtm: 'not-connected' });
    assert.equal(body.progress.done, 2);
    assert.equal(body.progress.total, 5);
    assert.deepEqual(body.steps, body.progress.steps);
    assert.doesNotMatch(JSON.stringify(body), /private-token|private-property-id|example\.com|roof repair/);

    assert.deepEqual(calls.map(call => call.method).sort(), ['GET', 'GET', 'GET', 'PATCH', 'POST']);
    for (const { url, method } of calls) {
        if (method === 'POST') continue;
        assert.equal(url.searchParams.get('organization_id'), `eq.${organizationId}`);
        const clientColumn = url.pathname.endsWith('/clients') ? 'id' : 'client_id';
        assert.equal(url.searchParams.get(clientColumn), `eq.${id}`);
    }
});
