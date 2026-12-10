import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

import { parseBotApprovalUpdate } from './approval-update';
import swingInn from './fixtures/swing-inn-approval-update.json';

const org = '00000000-0000-4000-8000-000000000001';
const otherOrg = '00000000-0000-4000-8000-000000000002';
const requestId = '00000000-0000-4000-8000-000000000003';
const otherRequest = '00000000-0000-4000-8000-000000000004';
const archivedRequest = '00000000-0000-4000-8000-000000000005';
const mockupRequest = '00000000-0000-4000-8000-000000000006';
const actor = '00000000-0000-4000-8000-000000000007';
const bot = '00000000-0000-4000-8000-000000000008';
const now = '2026-12-10T19:00:00Z';
const itemId = (position: number) => `00000000-0000-4000-8001-${String(position).padStart(12, '0')}`;
const versionId = (position: number) => `00000000-0000-4000-8002-${String(position).padStart(12, '0')}`;
const migrationUrl = new URL('../../migrations/176_approval_item_publishing.sql', import.meta.url);
const approval = { approvedBy: 'Cassidy', approvedAt: null };
const scheduled = { position: 1, version: 3, status: 'scheduled', scheduledOn: '2026-12-11', scheduledTime: '09:00' };

type Change = { field: string; old: unknown; new: unknown };
type Item = {
    itemId: string; position: number; version: number; status: string;
    scheduledOn: string | null; scheduledTime: string | null; scheduledAt: string | null;
    holdReason: string | null; internalApproval: { by: string; at: string; versionId: string } | null;
    changes: Change[];
};
type Result = { ok: true; requestId: string; changed: number; unchanged?: boolean; items: Item[] }
    | { ok: false; code: string; [field: string]: unknown };

async function database(t: TestContext) {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        create role anon;
        create role authenticated;
        create role service_role bypassrls;
        alter default privileges grant all on tables to anon, authenticated, service_role;
        alter default privileges grant execute on functions to anon, authenticated, service_role;
        create schema auth;
        create function auth.uid() returns uuid language sql stable as $$
          select nullif(current_setting('test.actor', true), '')::uuid
        $$;
        create table organizations (id uuid primary key);
        create table users (id uuid primary key);
        create table organization_members (organization_id uuid, user_id uuid, role text);
        create function public.get_user_org_ids() returns setof uuid
        language sql stable security definer set search_path = public as $$
          select organization_id from public.organization_members where user_id = auth.uid()
        $$;
        create table bot_api_keys (
            id uuid primary key, organization_id uuid not null references organizations(id) on delete cascade,
            name text not null, revoked_at timestamptz
        );
        create table approval_requests (
            id uuid primary key, organization_id uuid not null references organizations(id) on delete cascade,
            item_type text not null check (item_type in ('gbp_post', 'page', 'mockup')),
            archived_at timestamptz
        );
        create table approval_items (
            id uuid primary key, organization_id uuid not null references organizations(id) on delete cascade,
            request_id uuid not null references approval_requests(id) on delete cascade,
            item_type text not null check (item_type in ('gbp_post', 'page', 'mockup')),
            position integer not null check (position >= 1), current_version_id uuid,
            status text not null default 'pending' check (status in ('pending', 'approved', 'changes_requested')),
            decision_locked_at timestamptz, decision_lock_reason text,
            unique (request_id, position)
        );
        create table approval_item_versions (
            id uuid primary key, item_id uuid not null references approval_items(id) on delete cascade,
            organization_id uuid not null references organizations(id) on delete cascade,
            request_id uuid not null references approval_requests(id) on delete cascade,
            version_no integer not null check (version_no >= 1), payload jsonb not null,
            unique (item_id, version_no)
        );
        alter table approval_items add column released_version_id uuid references approval_item_versions(id);
        insert into organizations values ('${org}'), ('${otherOrg}');
        insert into users values ('${actor}');
        insert into organization_members values ('${org}', '${actor}', 'owner');
        insert into bot_api_keys values ('${bot}', '${org}', 'seo-manager', null);
        insert into approval_requests values
            ('${requestId}', '${org}', 'gbp_post', null),
            ('${otherRequest}', '${otherOrg}', 'gbp_post', null),
            ('${archivedRequest}', '${org}', 'gbp_post', now()),
            ('${mockupRequest}', '${org}', 'mockup', null);
        select set_config('test.actor', '${actor}', false);
    `);
    await db.exec(readFileSync(migrationUrl, 'utf8'));
    const versions = [3, 5, 3, 4, 2, 4, 1, 2];
    for (const [index, version] of versions.entries()) {
        const position = index + 1;
        await seedItem(db, itemId(position), versionId(position), requestId, 'gbp_post', position, version);
    }
    await seedItem(db, itemId(9), versionId(9), mockupRequest, 'mockup', 1, 1);
    await db.exec(`
        update approval_items set status = 'approved' where position = 1 and item_type = 'gbp_post';
        update approval_items set status = 'changes_requested' where position = 4;
    `);
    return db;
}

async function seedItem(db: PGlite, id: string, currentVersion: string, request: string, type: string, position: number, version: number) {
    await db.query(`
        insert into approval_items (id, organization_id, request_id, item_type, position)
        values ($1, $2, $3, $4, $5)
    `, [id, org, request, type, position]);
    await db.query(`
        insert into approval_item_versions (id, item_id, organization_id, request_id, version_no, payload)
        values ($1, $2, $3, $4, $5, '{"scheduledDate":"2026-12-01"}')
    `, [currentVersion, id, org, request, version]);
    await db.query('update approval_items set current_version_id = $1 where id = $2', [currentVersion, id]);
}

const rpc = 'select public.bot_update_approval_items($1,$2,$3,$4,$5,$6,$7) as result';
function args(items: unknown, internal: unknown = null, request = requestId, timestamp = now) {
    return [org, request, actor, bot, internal, items, timestamp];
}
async function update(db: PGlite, ...input: Parameters<typeof args>): Promise<Result> {
    const { rows } = await db.query<{ result: Result }>(rpc, args(...input));
    return rows[0].result;
}
async function auditCount(db: PGlite) {
    return (await db.query<{ count: number }>('select count(*)::int as count from approval_item_changes')).rows[0].count;
}

test('migration 176 records scheduling, publishing, holding, and rescheduling with the correct PT instants', async t => {
    const db = await database(t);
    const first = await update(db, [scheduled], approval);
    assert.ok(first.ok);
    assert.equal(first.changed, 4);
    assert.equal(first.items[0].scheduledAt, '2026-12-11T17:00:00Z');
    assert.deepEqual(first.items[0].internalApproval, { by: 'Cassidy', at: '2026-12-10T19:00:00+00:00', versionId: versionId(1) });

    const published = await update(db, [{ ...scheduled, status: 'published' }]);
    assert.ok(published.ok);
    assert.equal(published.changed, 1);
    assert.deepEqual(published.items[0].changes, [{ field: 'publish_status', old: 'scheduled', new: 'published' }]);

    const summer = await update(db, [{ ...scheduled, scheduledOn: '2026-07-11' }]);
    assert.ok(summer.ok);
    assert.equal(summer.items[0].scheduledAt, '2026-07-11T16:00:00Z');

    const held = await update(db, [{ position: 1, version: 3, status: 'on_hold', holdReason: 'Waiting' }]);
    assert.ok(held.ok);
    assert.deepEqual(
        [held.items[0].status, held.items[0].scheduledOn, held.items[0].scheduledTime, held.items[0].scheduledAt, held.items[0].holdReason],
        ['on_hold', null, null, null, 'Waiting'],
    );
    assert.equal(held.changed, 4);
    assert.deepEqual(held.items[0].internalApproval, first.items[0].internalApproval);

    const rescheduled = await update(db, [{ ...scheduled, position: undefined, itemId: itemId(1) }], {
        approvedBy: 'New approver', approvedAt: '2026-12-12T11:01:02-08:00',
    });
    assert.ok(rescheduled.ok);
    assert.equal(rescheduled.items[0].holdReason, null);
    assert.equal(rescheduled.changed, 5);
    assert.deepEqual(rescheduled.items[0].internalApproval, { by: 'New approver', at: '2026-12-12T19:01:02+00:00', versionId: versionId(1) });
    const item = (await db.query('select status, current_version_id from approval_items where id = $1', [itemId(1)])).rows[0];
    assert.deepEqual(item, { status: 'approved', current_version_id: versionId(1) });
    assert.deepEqual((await db.query('select payload from approval_item_versions where id = $1', [versionId(1)])).rows[0],
        { payload: { scheduledDate: '2026-12-01' } });
});

test('unchanged replay keeps the original approval timestamp, the same tuple, and no new audit entries', async t => {
    const db = await database(t);
    const initial = await update(db, [scheduled], approval);
    assert.ok(initial.ok);
    const tuple = () => db.query('select xmin::text from approval_items where id = $1', [itemId(1)]);
    const originalTuple = (await tuple()).rows;
    const replay = await update(db, [scheduled], approval, requestId, '2026-12-10T21:00:00Z');
    assert.ok(replay.ok);
    assert.equal(replay.changed, 0);
    assert.equal(replay.unchanged, true);
    assert.deepEqual(replay.items[0].changes, []);
    assert.deepEqual(replay.items[0].internalApproval, initial.items[0].internalApproval);
    assert.deepEqual((await tuple()).rows, originalTuple);
    const timestampOnly = await update(db, [scheduled], { ...approval, approvedAt: '2026-12-10T22:00:00Z' });
    assert.ok(timestampOnly.ok);
    assert.equal(timestampOnly.changed, 0);
    assert.deepEqual(timestampOnly.items[0].internalApproval, initial.items[0].internalApproval);
    assert.equal(await auditCount(db), 4);
    const audits = (await db.query(`
        select organization_id, request_id, item_id, field, old_value, new_value, actor_id, bot_key_id, approver_name
        from approval_item_changes order by field
    `)).rows;
    assert.deepEqual(audits, [
        ['internal_approval', initial.items[0].internalApproval],
        ['publish_status', 'scheduled'], ['scheduled_on', '2026-12-11'], ['scheduled_time', '09:00:00'],
    ].map(([field, newValue]) => ({
        organization_id: org, request_id: requestId, item_id: itemId(1), field, old_value: null,
        new_value: newValue, actor_id: actor, bot_key_id: bot, approver_name: 'Cassidy',
    })));

    await db.query(`
        insert into approval_item_versions (item_id, id, organization_id, request_id, version_no, payload)
        values ($1, $2, $3, $4, 4, '{}')
    `, [itemId(1), versionId(10), org, requestId]);
    await db.query('update approval_items set current_version_id = $1 where id = $2', [versionId(10), itemId(1)]);
    const revised = await update(db, [{ ...scheduled, version: 4 }], approval, requestId, '2026-12-10T21:00:00Z');
    assert.ok(revised.ok);
    assert.equal(revised.changed, 1);
    assert.deepEqual(revised.items[0].changes, [{
        field: 'internal_approval', old: initial.items[0].internalApproval,
        new: { by: 'Cassidy', at: '2026-12-10T21:00:00+00:00', versionId: versionId(10) },
    }]);
});

test('the RPC rejects stale, duplicate, missing, invalid, and mockup items atomically', async t => {
    const db = await database(t);
    assert.deepEqual(await update(db, [scheduled, { ...scheduled, position: 2 }], approval), {
        ok: false, code: 'version_mismatch', expected: 5, actual: 3,
    });
    assert.deepEqual(await update(db, [scheduled, { ...scheduled, position: 50 }]), {
        ok: false, code: 'item_not_found', position: 50,
    });
    assert.deepEqual(await update(db, [{ ...scheduled, position: undefined, itemId: itemId(9) }]), {
        ok: false, code: 'item_not_found', itemId: itemId(9),
    });
    for (const items of [
        [scheduled, { ...scheduled, position: undefined, itemId: itemId(1) }],
        [{ ...scheduled, status: 'published', scheduledOn: undefined, scheduledTime: undefined }],
        [{ ...scheduled, scheduledTime: undefined }],
        [scheduled, { ...scheduled, position: 2, version: 5, scheduledOn: '2026-02-30' }],
        [scheduled, { ...scheduled, position: 2, version: 5, scheduledTime: '24:00' }],
        [scheduled, { ...scheduled, position: 2, version: 5, holdReason: 'Invalid' }],
    ]) {
        assert.deepEqual(await update(db, items, approval), { ok: false, code: 'invalid_request' });
    }
    assert.deepEqual(await update(db, [{ ...scheduled, version: 1 }], approval, mockupRequest), { ok: false, code: 'invalid_request' });
    for (const id of [otherRequest, archivedRequest, itemId(10)]) {
        assert.deepEqual(await update(db, [scheduled], approval, id), { ok: false, code: 'not_found' });
    }
    assert.equal(await auditCount(db), 0);
    assert.equal((await db.query('select id from approval_items where publish_status is not null or internal_approved_at is not null')).rows.length, 0);
});

test('CHECK constraints enforce publishing and approval state on direct writes', async t => {
    const db = await database(t);
    for (const fields of [
        "publish_status = 'approved'", "publish_status = 'scheduled'", "publish_status = 'published'",
        "publish_status = 'scheduled', scheduled_on = '2026-12-11'",
        "publish_status = 'on_hold', scheduled_on = '2026-12-11'",
        "publish_status = 'on_hold', scheduled_time = '09:00'",
        "scheduled_time = '09:00'", "hold_reason = 'Waiting'",
        "publish_status = 'on_hold', hold_reason = repeat('x', 501)",
        "internal_approved_by = 'Cassidy'",
        `internal_approved_version_id = '${versionId(1)}', internal_approved_at = now()`,
        `internal_approved_version_id = '${versionId(1)}', internal_approved_at = now(), internal_approved_by = ''`,
        `internal_approved_version_id = '${versionId(1)}', internal_approved_at = now(), internal_approved_by = repeat('x', 121)`,
        "status = 'scheduled'",
    ]) {
        await assert.rejects(db.exec(`update approval_items set ${fields}`), /check constraint/, fields);
    }
    const { rows } = await db.query(`
        update approval_items set publish_status = 'published', scheduled_on = '2026-12-10'
        where id = $1
        returning publish_status, scheduled_on::text, scheduled_time::text
    `, [itemId(1)]);
    assert.deepEqual(rows, [{ publish_status: 'published', scheduled_on: '2026-12-10', scheduled_time: null }]);
});

test('only service_role executes the RPC and audit reads follow the organization membership policy', async t => {
    const db = await database(t);
    await db.exec('set role service_role');
    assert.ok((await update(db, [scheduled], approval)).ok);
    for (const role of ['authenticated', 'anon']) {
        await db.exec(`reset role; set role ${role}`);
        await assert.rejects(db.query(rpc, args([scheduled])), /permission denied for function/);
        await assert.rejects(db.exec('delete from approval_item_changes'), /permission denied/);
    }
    await assert.rejects(db.exec('select * from approval_item_changes'), /permission denied/);
    await db.exec('reset role; set role authenticated');
    assert.equal(await auditCount(db), 4);
    await db.query("select set_config('test.actor', $1, false)", [otherOrg]);
    assert.equal(await auditCount(db), 0);
});

test('Swing Inn updates keep date-only publishing timeless and approval scoped to the approved call', async t => {
    const db = await database(t);
    await db.query("update approval_items set status = 'pending' where request_id = $1", [requestId]);
    const approved = parseBotApprovalUpdate(swingInn.approved);
    const onHold = parseBotApprovalUpdate(swingInn.onHold);
    assert.ok(approved.ok);
    assert.ok(onHold.ok);
    const result = await update(db, approved.command.items, approved.command.approval);
    assert.ok(result.ok);
    assert.equal(result.requestId, requestId);
    assert.equal(result.changed, 27);
    assert.deepEqual(result.items.map(item => item.position), [1, 4, 3, 5, 2, 6, 8]);
    assert.equal(result.items[0].scheduledOn, '2026-12-10');
    assert.equal(result.items[0].scheduledTime, null);
    assert.equal(result.items[0].scheduledAt, null);
    assert.equal(result.items.find(item => item.position === 4)?.scheduledAt, '2026-12-11T17:00:00Z');

    const held = await update(db, onHold.command.items, onHold.command.approval);
    assert.ok(held.ok);
    assert.equal(held.changed, 2);
    assert.deepEqual(held.items.map(item => item.position), [7]);
    assert.equal(held.items[0].internalApproval, null);

    const stored = await db.query(`
        select i.position, v.version_no, i.status, i.publish_status, i.scheduled_on::text, i.scheduled_time::text,
               i.hold_reason, i.internal_approved_by, i.internal_approved_at, i.internal_approved_version_id
        from approval_items i join approval_item_versions v on v.id = i.current_version_id
        where i.request_id = $1 order by i.position
    `, [requestId]);
    assert.deepEqual(stored.rows, [
        [1, 3, 'published', '2026-12-10', null, null],
        [2, 5, 'scheduled', '2026-12-16', '09:00:00', null],
        [3, 3, 'scheduled', '2026-12-12', '09:00:00', null],
        [4, 4, 'scheduled', '2026-12-11', '09:00:00', null],
        [5, 2, 'scheduled', '2026-12-15', '09:00:00', null],
        [6, 4, 'scheduled', '2026-12-17', '09:00:00', null],
        [7, 1, 'on_hold', null, null, "Waiting on Christmas Eve, New Year's Eve and New Year's Day hours."],
        [8, 2, 'scheduled', '2026-12-29', '09:00:00', null],
    ].map(([position, version_no, publish_status, scheduled_on, scheduled_time, hold_reason]) => ({
        position, version_no, status: 'pending', publish_status, scheduled_on, scheduled_time, hold_reason,
        internal_approved_by: position === 7 ? null : 'Cassidy',
        internal_approved_at: position === 7 ? null : new Date(now),
        internal_approved_version_id: position === 7 ? null : versionId(Number(position)),
    })));
    assert.equal(await auditCount(db), 29);
    for (const { command } of [approved, onHold]) {
        const replay = await update(db, command.items, command.approval, requestId, '2026-12-10T21:00:00Z');
        assert.ok(replay.ok);
        assert.equal(replay.changed, 0);
        assert.equal(replay.unchanged, true);
        assert.equal(await auditCount(db), 29);
    }
});
