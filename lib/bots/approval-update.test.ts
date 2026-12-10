import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';

import { middleware } from '../../middleware';
import type { createAdminClient } from '../supabase/admin';
import { createBotApprovalUpdateRoute } from './approval-update-route';
import { parseBotApprovalUpdate, ptWallTimeToIso } from './approval-update';
import swingInn from './fixtures/swing-inn-approval-update.json';
import { hashBotKey } from './keys';
import { botCan } from './task-create';

const requestId = '00000000-0000-4000-8000-000000000001';
const itemId = '00000000-0000-4000-8000-00000000000a';
const orgId = '00000000-0000-4000-8000-000000000002';
const actorId = '00000000-0000-4000-8000-000000000003';
const keyId = '00000000-0000-4000-8000-000000000004';
const auth = 'Bearer seo_bot_approval_fixture';
const url = 'https://agency.example.test/api/bots/approvals/' + requestId;

const published = { position: 1, version: 3, status: 'published', scheduledDate: '2026-12-10' };
const scheduled = { ...published, status: 'scheduled', scheduledTime: '09:00' };
const held = { position: 1, version: 3, status: 'on_hold' };

test('parses the Swing Inn updates and normalizes approval and wall-clock fields for SQL', () => {
    const parsed = parseBotApprovalUpdate(swingInn.approved);
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.command.approval, { approvedBy: 'Cassidy', approvedAt: null });
    assert.deepEqual(parsed.command.items.map(item => item.position), [1, 4, 3, 5, 2, 6, 8]);
    assert.deepEqual(parsed.command.items[0], {
        position: 1, version: 3, status: 'published',
        scheduledOn: '2026-12-10', scheduledTime: null, holdReason: null,
    });
    const onHold = parseBotApprovalUpdate(swingInn.onHold);
    assert.ok(onHold.ok);
    assert.equal(onHold.command.approval, null);
    assert.deepEqual(onHold.command.items.map(item => item.position), [7]);
    const normalized = parseBotApprovalUpdate({
        approval: { approvedBy: ' Cassidy ', approvedAt: '2026-12-10T09:00:00-08:00' },
        items: [{ itemId: itemId.toUpperCase(), version: 3, status: 'on hold', holdReason: 'Waiting' }],
    });
    assert.ok(normalized.ok);
    assert.deepEqual(normalized.command.approval, { approvedBy: 'Cassidy', approvedAt: '2026-12-10T09:00:00-08:00' });
    assert.deepEqual(normalized.command.items[0], {
        itemId, version: 3, status: 'on_hold', scheduledOn: null, scheduledTime: null, holdReason: 'Waiting',
    });
});

test('requires a date for published items and a time for scheduled items', () => {
    const timeless = parseBotApprovalUpdate({ items: [published] });
    assert.ok(timeless.ok);
    assert.equal(timeless.command.items[0].scheduledOn, '2026-12-10');
    assert.equal(timeless.command.items[0].scheduledTime, null);
    for (const [item, message] of [
        [{ ...published, scheduledDate: undefined }, /require scheduledDate/],
        [{ ...scheduled, scheduledTime: undefined }, /require scheduledTime/],
    ] as const) {
        const parsed = parseBotApprovalUpdate({ items: [item] });
        assert.ok(!parsed.ok);
        assert.match(parsed.error, message);
    }
});

test('rejects invalid state combinations, calendar dates, times, selectors, and versions', () => {
    for (const item of [
        { ...scheduled, scheduledDate: undefined }, { ...published, holdReason: 'Waiting' },
        { ...held, scheduledDate: '2026-12-10' }, { ...held, scheduledTime: '09:00' },
        { ...held, holdReason: 'x'.repeat(501) }, { ...held, holdReason: '\ud800' }, { ...held, status: 'approved' },
        { ...published, scheduledDate: '2026-02-30' }, { ...published, scheduledDate: '2025-02-29' },
        { ...published, scheduledDate: '2026-1-01' }, { ...scheduled, scheduledTime: '24:00' },
        { ...scheduled, scheduledTime: '9:00am' }, { ...scheduled, scheduledTime: '09:00:00' },
        { ...held, position: 0 }, { ...held, position: 1.2 }, { ...held, itemId },
        { ...held, position: undefined }, { ...held, position: undefined, itemId: 'wrong' },
        { ...held, version: 0 }, { ...held, version: 2.5 }, { ...held, version: '3' },
    ]) {
        const parsed = parseBotApprovalUpdate({ items: [item] });
        assert.ok(!parsed.ok, JSON.stringify(item));
        assert.equal(parsed.code, 'invalid_request');
    }
    assert.ok(parseBotApprovalUpdate({ items: [{ ...scheduled, scheduledDate: '2028-02-29' }] }).ok);
});

test('rejects invalid approvals, repeated selectors, and item counts outside the allowed range', () => {
    for (const approval of [
        null, {}, { approvedBy: '  ' }, { approvedBy: 'x'.repeat(121) }, { approvedBy: 'Cassidy\0' },
        { approvedBy: 'Cassidy', approvedAt: '2026-12-10T09:00:00' },
        { approvedBy: 'Cassidy', approvedAt: '2026-02-30T09:00:00Z' },
        { approvedBy: 'Cassidy', approvedAt: '2026-12-10T24:00:00Z' },
    ]) {
        assert.ok(!parseBotApprovalUpdate({ approval, items: [published] }).ok);
    }
    const byId = { ...held, position: undefined, itemId };
    for (const items of [
        [], [published, held], [byId, { ...byId, itemId: itemId.toUpperCase() }],
        Array.from({ length: 51 }, (_, index) => ({ ...held, position: index + 1 })),
    ]) {
        assert.ok(!parseBotApprovalUpdate({ items }).ok);
    }
});

test('rejects forbidden keys at each level and limits JSON to 4 MB', () => {
    for (const key of ['organizationId', 'token', 'link', 'share', 'revoked', 'stage', 'sentAt', 'releasedVersionId', 'status']) {
        assert.ok(!parseBotApprovalUpdate({ items: [held], [key]: 'fixture' }).ok, key);
    }
    for (const body of [
        { items: [{ ...held, organizationId: orgId }] },
        { items: [held], approval: { approvedBy: 'Cassidy', token: 'fixture' } },
    ]) {
        assert.ok(!parseBotApprovalUpdate(body).ok);
    }
    const oversized = parseBotApprovalUpdate({ items: [{ ...held, holdReason: '💡'.repeat(1048576) }] });
    assert.ok(!oversized.ok);
    assert.match(oversized.error, /4 MB/);
});

test('approval updates are limited to the SEO manager and local SEO specialist', () => {
    for (const [name, expected] of [
        ['seo-manager', true], [' Local-SEO-Specialist ', true],
        ['performance-watch', false], ['content-writer', false],
    ] as const) {
        assert.equal(botCan(name, 'approvals:update'), expected, name);
    }
});

test('PT wall time converts to UTC with the correct seasonal offset', () => {
    assert.equal(ptWallTimeToIso('2026-12-11', '09:00'), '2026-12-11T17:00:00.000Z');
    assert.equal(ptWallTimeToIso('2026-07-11', '09:00'), '2026-07-11T16:00:00.000Z');
    assert.equal(ptWallTimeToIso('2026-12-10', null), null);
    assert.equal(ptWallTimeToIso('2026-12-10'), null);
    assert.equal(ptWallTimeToIso(null, '09:00'), null);
    assert.equal(ptWallTimeToIso(null, null), null);
    assert.equal(ptWallTimeToIso('2026-03-08', '02:30'), '2026-03-08T10:30:00.000Z');
    assert.equal(ptWallTimeToIso('2026-11-01', '01:30'), '2026-11-01T09:30:00.000Z');
});

test('middleware forwards approval PATCH requests for bearer validation and restricts the route shape', async () => {
    for (const route of [url, url.replace(requestId, 'invalid-id')]) {
        for (const authorization of [undefined, 'Bearer invalid', auth]) {
            const response = await middleware(new NextRequest(route, {
                method: 'PATCH', headers: authorization ? { authorization } : {},
            }));
            assert.equal(response.headers.get('x-middleware-next'), '1');
        }
    }
    for (const [route, method] of [
        [url, 'DELETE'], [url + '/send', 'PATCH'], [url.replace(requestId, 'internal-link'), 'PATCH'],
    ]) {
        const response = await middleware(new NextRequest(route, { method, headers: { authorization: auth } }));
        assert.equal(response.status, 403);
    }
});

function routeFixture({
    name = 'seo-manager', revokedAt = null as string | null, actorFound = true,
    rpc = { data: { ok: true, requestId, changed: 2, items: [] } } as { data?: object; error?: object },
} = {}) {
    type Row = Record<string, unknown>;
    const records: Record<string, Row[]> = {
        bot_api_keys: [{ id: keyId, organization_id: orgId, name, revoked_at: revokedAt, key_hash: hashBotKey(auth.slice(7)) }],
        users: actorFound ? [{ id: actorId }] : [],
    };
    const calls: Row[] = [];
    const admin = {
        from(table: string) {
            let rows = records[table];
            const query = {
                select() { return query; },
                eq(column: string, value: unknown) { rows = rows.filter(row => row[column] === value); return query; },
                async maybeSingle() { return { data: rows[0] ?? null }; },
            };
            return query;
        },
        async rpc(name: string, args: Row) {
            assert.equal(name, 'bot_update_approval_items');
            calls.push(args);
            return rpc;
        },
    } as unknown as ReturnType<typeof createAdminClient>;
    const patch = createBotApprovalUpdateRoute({
        createAdminClient: () => admin,
        resolveBotActorLookup: () => ({ kind: 'id', value: actorId }),
    });
    function send(body = JSON.stringify({ items: [published] }), authorization: string | null = auth, id = requestId) {
        return patch(new Request(url, {
            method: 'PATCH', headers: authorization ? { authorization } : {}, body,
        }), { params: Promise.resolve({ id }) });
    }
    return { send, calls };
}

test('route rejects missing, malformed, unknown, and revoked keys without an RPC', async () => {
    const live = routeFixture();
    const revoked = routeFixture({ revokedAt: '2026-12-10T00:00:00Z' });
    for (const [fixture, authorization, code] of [
        [live, null, 'missing_api_key'], [live, 'Bearer invalid', 'invalid_api_key'],
        [live, 'Bearer seo_bot_unknown', 'invalid_api_key'], [revoked, auth, 'invalid_api_key'],
    ] as const) {
        const response = await fixture.send(undefined, authorization);
        assert.equal(response.status, 401);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal((await response.json()).code, code);
        assert.equal(fixture.calls.length, 0);
    }
});

test('route rejects a disallowed bot without invoking the RPC', async () => {
    const fixture = routeFixture({ name: 'performance-watch' });
    const response = await fixture.send();
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'forbidden');
    assert.equal(fixture.calls.length, 0);
});

test('route takes tenant scope from the key and rejects a supplied organizationId', async () => {
    const result = {
        ok: true, requestId, changed: 2,
        items: [{ itemId, status: 'published', scheduledOn: '2026-12-10', scheduledTime: null, scheduledAt: null }],
    };
    const fixture = routeFixture({ name: ' Local-SEO-Specialist ', rpc: { data: result } });
    const rejected = await fixture.send(JSON.stringify({ items: [published], organizationId: actorId }));
    assert.equal(rejected.status, 403);
    assert.equal((await rejected.json()).code, 'forbidden');
    assert.equal(fixture.calls.length, 0);

    const response = await fixture.send();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), result);
    assert.deepEqual(fixture.calls, [{
        p_organization_id: orgId, p_request_id: requestId, p_actor_id: actorId, p_bot_key_id: keyId,
        p_approval: null,
        p_items: [{
            position: 1, version: 3, status: 'published',
            scheduledOn: '2026-12-10', scheduledTime: null, holdReason: null,
        }],
    }]);
});

test('route returns input and attribution errors before invoking the RPC', async () => {
    const fixture = routeFixture({ actorFound: false });
    const badJson = await fixture.send('{');
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).code, 'invalid_json');
    const badId = await fixture.send(undefined, auth, 'invalid-id');
    assert.equal(badId.status, 400);
    assert.equal((await badId.json()).code, 'invalid_request');
    const noActor = await fixture.send();
    assert.equal(noActor.status, 409);
    assert.equal((await noActor.json()).code, 'actor_not_found');
    assert.equal(fixture.calls.length, 0);
});

test('route maps RPC failure codes and preserves conflict and item details', async () => {
    for (const [data, status] of [
        [{ ok: false, code: 'not_found' }, 404],
        [{ ok: false, code: 'item_not_found', position: 2 }, 404],
        [{ ok: false, code: 'version_mismatch', expected: 3, actual: 2 }, 409],
        [{ ok: false, code: 'invalid_request' }, 400],
    ] as const) {
        const response = await routeFixture({ rpc: { data } }).send();
        assert.equal(response.status, status);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const body = await response.json();
        for (const [key, value] of Object.entries(data)) {
            if (key !== 'ok') assert.equal(body[key], value);
        }
    }
    const unavailable = await routeFixture({ rpc: { error: { message: 'private detail' } } }).send();
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).code, 'unavailable');
});
