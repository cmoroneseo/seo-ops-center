import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import * as userRoute from '../../app/api/clients/[id]/station/route.ts';
import * as botRoute from '../../app/api/bots/clients/[id]/station/route.ts';
import { middleware } from '../../middleware.ts';
import { stationLineEnabled } from './flags.ts';
import { botStationAuthorization, createStationHandlers, userStationAuthorization } from './handlers.ts';
import { createStationStore, stationClientInScope } from '../supabase/client-stations.ts';

const methods = ['GET', 'POST', 'PATCH'] as const;
const id = '11111111-1111-1111-1111-111111111111';
const organizationId = '22222222-2222-2222-2222-222222222222';
const userId = '33333333-3333-3333-3333-333333333333';
const context = { params: Promise.resolve({ id }) };
const userPath = `/api/clients/${id}/station`;
const botPath = `/api/bots/clients/${id}/station`;
const keyHeader = 'Bearer seo_bot_fixture';
const key = { id: 'bot-fixture', organizationId, name: 'SEO Manager', revokedAt: null };
const user = { ok: true, organizationId, clientId: id, userId, actorName: 'Carlos', role: 'admin' } as const;

function request(path: string, method: string, body?: unknown, authorization?: string) {
    return new NextRequest('https://station.example.test' + path, {
        method,
        headers: authorization ? { authorization } : undefined,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

function unexpected(): never {
    assert.fail('Unexpected auth or storage call');
}

test('station flag enables only the literal value true', () => {
    assert.equal(stationLineEnabled({}), false);
    for (const value of ['', 'false', 'TRUE', '1', ' true ']) {
        assert.equal(stationLineEnabled({ STATION_LINE_ENABLED: value }), false);
    }
    assert.equal(stationLineEnabled({ STATION_LINE_ENABLED: 'true' }), true);
});

test('all six real handlers and middleware return an empty 404 with the flag off', async t => {
    t.mock.method(globalThis, 'fetch', unexpected);
    const original = process.env.STATION_LINE_ENABLED;
    delete process.env.STATION_LINE_ENABLED;
    t.after(() => {
        if (original === undefined) delete process.env.STATION_LINE_ENABLED;
        else process.env.STATION_LINE_ENABLED = original;
    });

    for (const [route, path] of [[userRoute, userPath], [botRoute, botPath]] as const) {
        for (const method of methods) {
            for (const credential of [undefined, keyHeader]) {
                const req = request(path, method, undefined, credential);
                const checks = [
                    await route[method](req, context),
                    await middleware(req),
                    await createStationHandlers({ enabled: stationLineEnabled, authorize: unexpected, createStore: unexpected })[method](req, context),
                ];
                for (const response of checks) {
                    assert.equal(response.status, 404, `${method} ${path}`);
                    assert.equal(await response.text(), '');
                }
            }
        }
    }
});

test('middleware lets the enabled station handlers authorize their own requests', async t => {
    t.mock.method(globalThis, 'fetch', unexpected);
    const original = process.env.STATION_LINE_ENABLED;
    process.env.STATION_LINE_ENABLED = 'true';
    t.after(() => {
        if (original === undefined) delete process.env.STATION_LINE_ENABLED;
        else process.env.STATION_LINE_ENABLED = original;
    });

    for (const method of methods) {
        for (const req of [request(userPath, method), request(botPath, method), request(botPath, method, undefined, keyHeader)]) {
            assert.equal((await middleware(req)).headers.get('x-middleware-next'), '1');
        }
        assert.equal((await middleware(request(userPath, method, undefined, keyHeader))).status, 403);
    }
    assert.equal((await middleware(request(botPath, 'DELETE', undefined, keyHeader))).status, 403);
    assert.equal((await middleware(request(botPath + '/other', 'PATCH', undefined, keyHeader))).status, 403);
});

test('session routes enforce membership on reads and management on writes', async () => {
    for (const status of [401, 403]) {
        const deny = async () => ({ ok: false, status, error: 'Denied' } as const);
        const handlers = createStationHandlers({
            enabled: () => true, authorize: userStationAuthorization(deny, deny), createStore: unexpected,
        });
        for (const method of methods) {
            assert.equal((await handlers[method](request(userPath, method), context)).status, status);
        }
    }

    const viewer = async () => ({ ...user, role: 'viewer' });
    const authorize = userStationAuthorization(viewer, viewer);
    assert.equal((await authorize(request(userPath, 'GET'), id, 'GET')).ok, true);
    for (const method of ['POST', 'PATCH'] as const) {
        const access = await authorize(request(userPath, method), id, method);
        assert.equal(access.ok, false);
        if (!access.ok) assert.equal(access.response.status, 403);
    }
});

test('bot routes enforce valid credentials and client scope on every method', async () => {
    const handlers = createStationHandlers({
        enabled: () => true,
        authorize: botStationAuthorization(async token => token === 'seo_bot_fixture' ? key : null, async scope => {
            assert.deepEqual(scope, { organizationId, clientId: id });
            return false;
        }),
        createStore: unexpected,
    });
    for (const method of methods) {
        for (const [credential, status, code] of [
            [undefined, 401, 'missing_api_key'],
            ['Bearer seo_bot_wrong', 401, 'invalid_api_key'],
            [keyHeader, 403, 'forbidden'],
        ] as const) {
            const response = await handlers[method](request(botPath, method, undefined, credential), context);
            assert.equal(response.status, status);
            assert.equal((await response.json()).code, code);
        }
    }
});

const originalRow = {
    client_id: id, organization_id: organizationId, station: 'onboarding', owner: null, due_date: null,
    entered_at: '2026-12-09T09:00:00Z', updated_at: '2026-12-09T09:00:00Z', created_at: '2026-12-09T09:00:00Z',
    blocker_type: null, blocker_text: null,
};

function fixture(family: 'user' | 'bot', conflict = false) {
    const actor = family === 'user' ? user.actorName : key.name;
    const calls: { url: URL; body: Record<string, unknown> }[] = [];
    // The Supabase query builder serializes requests into a local stub transport.
    const admin = createClient('https://station-db.example.test', 'fixture', {
        auth: { autoRefreshToken: false, persistSession: false },
        global: {
            async fetch(input, init) {
                const url = new URL(String(input));
                const body = init?.body ? JSON.parse(String(init.body)) : {};
                calls.push({ url, body });
                if (url.pathname.endsWith('/move_client_station')) {
                    if (conflict) return Response.json({ code: 'P0001', message: 'station_changed' }, { status: 400 });
                    return Response.json({
                        state: { ...originalRow, station: body.p_to_station },
                        transition: {
                            id: 'fixture-transition',
                            organization_id: organizationId, client_id: id,
                            from_station: 'onboarding', to_station: body.p_to_station, actor: body.p_actor,
                            note: body.p_note, gate_warnings: body.p_gate_warnings, created_at: originalRow.created_at,
                        },
                    });
                }
                if (url.pathname.endsWith('/update_client_station_details')) {
                    return Response.json({ ...originalRow, ...body.p_patch });
                }
                if (url.pathname.endsWith('/client_station_state')) return Response.json([originalRow]);
                if (url.pathname.endsWith('/client_station_transitions')) return Response.json([]);
                if (url.pathname.endsWith('/clients')) return Response.json([{ id }]);
                return unexpected();
            },
        },
    });
    const authorize = family === 'user'
        ? userStationAuthorization(async () => user, async () => user)
        : botStationAuthorization(async () => key, scope => stationClientInScope(admin, scope));
    const handlers = createStationHandlers({ enabled: () => true, authorize, createStore: () => createStationStore(admin) });
    const send = (method: typeof methods[number], body?: unknown) =>
        handlers[method](request(family === 'user' ? userPath : botPath, method, body, family === 'bot' ? keyHeader : undefined), context);
    return { calls, send, actor };
}

for (const family of ['user', 'bot'] as const) {
    test(`${family} route reads recent scoped history and records warning-only moves through the RPC`, async () => {
        const { calls, send, actor } = fixture(family);
        const read = await send('GET');
        assert.equal(read.status, 200);
        assert.equal((await read.json()).state.station, 'onboarding');
        const history = calls.find(call => call.url.pathname.endsWith('/client_station_transitions'))?.url.searchParams;
        assert.equal(history?.get('limit'), '50');
        assert.equal(history?.get('order'), 'created_at.desc');
        assert.equal(history?.get('organization_id'), `eq.${organizationId}`);
        assert.equal(history?.get('client_id'), `eq.${id}`);

        const gate = 'access_tracking_gate';
        const detail = 'GA4 permission pending';
        const gateWarnings = [{ gate, status: 'failed', detail }];
        const moved = await send('POST', { toStation: 'research', note: ' Ready ', gateChecks: [{ gate, ok: false, detail }] });
        assert.equal(moved.status, 200);
        const result = await moved.json();
        assert.equal(result.state.station, 'research');
        assert.deepEqual(result.transition.gateWarnings, gateWarnings);
        assert.deepEqual(calls.at(-1)?.body, {
            p_organization_id: organizationId, p_client_id: id, p_to_station: 'research',
            p_actor: actor, p_note: 'Ready', p_gate_warnings: gateWarnings, p_expected_from_station: 'onboarding',
        });
        assert.equal((await send('POST', { toStation: 'research' })).status, 200);
        assert.deepEqual(calls.at(-1)?.body.p_gate_warnings, [{ gate, status: 'not_checked' }]);
    });

    test(`${family} route rejects invalid moves and blocker edits before any mutation`, async () => {
        const { calls, send } = fixture(family);
        for (const [method, body, code] of [
            ['POST', { toStation: 'invalid' }, 'unknown_station'],
            ['POST', { toStation: 'onboarding' }, 'same_station'],
            ['POST', { toStation: 'measure', note: ' \t ' }, 'forward_skip_requires_note'],
            ['POST', { toStation: 'research', gateChecks: [{ gate: 'access_tracking_gate', ok: 'true' }] }, 'invalid_gate_checks'],
            ['PATCH', { blockerType: 'client' }, 'invalid_blocker'],
            ['PATCH', { blockerType: null, blockerText: 'pending' }, 'invalid_blocker'],
            ['PATCH', { dueDate: '2026-02-30' }, 'invalid_due_date'],
        ] as const) {
            const response = await send(method, body);
            assert.equal(response.status, 400);
            assert.equal((await response.json()).code, code);
        }
        assert.equal(calls.some(call => call.url.pathname.includes('/rpc/')), false);
        const updated = await send('PATCH', { owner: ' SEO Manager ', blockerType: null, blockerText: null });
        assert.equal(updated.status, 200);
        assert.equal((await updated.json()).state.owner, 'SEO Manager');
        assert.deepEqual(calls.at(-1)?.body, {
            p_organization_id: organizationId, p_client_id: id,
            p_patch: { owner: 'SEO Manager', blocker_type: null, blocker_text: null },
        });
    });
}

test('a concurrent station change returns a conflict so the caller can recompute gate checks', async () => {
    const response = await fixture('user', true).send('POST', { toStation: 'research' });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'station_changed');
});
