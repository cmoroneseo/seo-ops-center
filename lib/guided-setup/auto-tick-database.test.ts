import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createClient } from '@supabase/supabase-js';
import { applyAutoTicks } from './auto-tick-server';
import { previewAutoTickUndo, undoAutoTicks } from './auto-tick-undo';

const uuid = (number: number) => `a0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const scope = { organizationId: uuid(100), clientId: uuid(101) };
const tickType = 'setup.plan_item_auto_ticked';
const undoType = 'setup.plan_item_auto_tick_undone';

/** Translate the test client's PostgREST filters into parameterized SQL. */
function fakeAdmin(db: PGlite, beforePatch: (id: string) => Promise<unknown>, rejectAudit: () => boolean) {
    const writes: string[] = [];
    const admin = createClient('https://supabase.example.test', 'test-key', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
            fetch: async (input, init) => {
                const url = new URL(String(input));
                const table = url.pathname.split('/').at(-1)!;
                assert.match(table, /^(client_integrations|marketing_plan_items|client_activity_log)$/);
                if (init?.method === 'POST') {
                    assert.equal(table, 'client_activity_log');
                    const log = JSON.parse(String(init.body));
                    assert.equal(log.organization_id, scope.organizationId);
                    assert.equal(log.client_id, scope.clientId);
                    if (rejectAudit()) return Response.json({ message: 'Audit rejected' }, { status: 403 });
                    await db.query(
                        `insert into client_activity_log (id, organization_id, client_id, event_type, actor_name, metadata)
                         values ($1, $2, $3, $4, $5, $6)`,
                        [log.id, log.organization_id, log.client_id, log.event_type, log.actor_name, log.metadata],
                    );
                    writes.push(log.event_type);
                    return new Response(null, { status: 201 });
                }

                assert.equal(url.searchParams.get('organization_id'), `eq.${scope.organizationId}`);
                assert.equal(url.searchParams.get('client_id'), `eq.${scope.clientId}`);
                const params: unknown[] = [];
                const bind = (value: unknown) => `$${params.push(value)}`;
                const filters: string[] = [];
                for (const [column, filter] of url.searchParams) {
                    if (['select', 'order', 'offset', 'limit'].includes(column)) continue;
                    assert.match(column, /^(organization_id|client_id|id|template_key|title|status|task_id|updated_at|service|event_type|occurred_at)$/);
                    if (filter.startsWith('in.(')) {
                        filters.push(`${column} in (${filter.slice(4, -1).split(',').map(bind).join(',')})`);
                    } else if (filter === 'is.null') {
                        filters.push(`${column} is null`);
                    } else {
                        assert.match(filter, /^(eq|gte)\./);
                        filters.push(`${column} ${filter.startsWith('eq.') ? '=' : '>='} ${bind(filter.slice(filter.indexOf('.') + 1))}`);
                    }
                }
                const where = filters.join(' and ');
                if (init?.method === 'PATCH') {
                    assert.equal(table, 'marketing_plan_items');
                    const id = url.searchParams.get('id')!.slice(3);
                    await beforePatch(id);
                    const body = JSON.parse(String(init.body));
                    const { rows } = await db.query(
                        `update marketing_plan_items set status = ${bind(body.status)}, updated_at = ${bind(body.updated_at)}
                         where ${where} returning title, updated_at::text as updated_at`,
                        params,
                    );
                    return Response.json(rows);
                }
                assert.equal(init?.method, 'GET');
                const columns = url.searchParams.get('select')!.split(',').map(column => {
                    assert.match(column, /^[a-z_]+$/);
                    return column === 'updated_at' ? 'updated_at::text as updated_at' : column;
                });
                const { rows } = await db.query(
                    `select ${columns.join(',')} from ${table} where ${where} order by id
                     limit ${bind(url.searchParams.get('limit'))} offset ${bind(url.searchParams.get('offset') ?? 0)}`,
                    params,
                );
                return Response.json(rows);
            },
        },
    });
    return { admin, writes };
}

async function fixture(db: PGlite) {
    await db.exec(`
        create function uuid_generate_v4() returns uuid language sql as 'select gen_random_uuid()';
        create function get_user_org_ids() returns setof uuid language sql as 'select null::uuid';
        create table organizations (id uuid primary key);
        create table clients (id uuid primary key);
        create table users (id uuid primary key);
        create table tasks (id uuid primary key);
        create table client_integrations (
            id uuid primary key default gen_random_uuid(), organization_id uuid, client_id uuid,
            service text, credentials jsonb, connected_at timestamptz, sync_status text, error_message text
        );
        insert into organizations values ('${scope.organizationId}');
        insert into clients values ('${scope.clientId}'), ('${uuid(102)}');
        insert into tasks values ('${uuid(99)}');
    `);
    for (const name of ['005_client_activity_log', '021_marketing_plans']) {
        await db.exec(readFileSync(new URL(`../../migrations/${name}.sql`, import.meta.url), 'utf8'));
    }
    await db.exec(`
        alter table marketing_plan_items add column template_key text;
        insert into client_integrations (organization_id, client_id, service, credentials, sync_status)
        values ('${scope.organizationId}', '${scope.clientId}', 'ga4', '{"property_id":"123"}', 'active');
        insert into marketing_plans (id, organization_id, client_id, title)
        values ('${uuid(103)}', '${scope.organizationId}', '${scope.clientId}', 'Plan'),
               ('${uuid(104)}', '${scope.organizationId}', '${uuid(102)}', 'Other plan');
        insert into marketing_plan_items (id, marketing_plan_id, organization_id, client_id, step_key, title)
        select id, '${uuid(103)}', '${scope.organizationId}', '${scope.clientId}', 'setup', 'Connect Google Analytics 4'
        from unnest(array[${[1, 2, 3, 4, 5, 6].map(n => `'${uuid(n)}'`).join(',')}]::uuid[]) ids(id);
        update marketing_plan_items set status = 'done' where id = '${uuid(5)}';
        update marketing_plan_items set status = 'ignored' where id = '${uuid(6)}';
        insert into marketing_plan_items (id, marketing_plan_id, organization_id, client_id, step_key, title)
        values ('${uuid(7)}', '${uuid(104)}', '${scope.organizationId}', '${uuid(102)}', 'setup', 'Connect Google Analytics 4');
    `);
}

test('conditional auto-tick and undo preserve linked, already-done, ignored, and other-client items', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await fixture(db);
    const { admin, writes } = fakeAdmin(db, async id => {
        if (id === uuid(2)) await db.query('update marketing_plan_items set task_id = $1 where id = $2', [uuid(99), id]);
        if (id === uuid(3)) await db.query("update marketing_plan_items set status = 'done' where id = $1", [id]);
    }, () => false);

    const result = await applyAutoTicks(admin, scope);
    assert.equal(result.ticked, 2);
    assert.deepEqual(writes, [tickType, tickType]);
    const { rows: tickEvents } = await db.query<{ id: string; actor_name: string; metadata: Record<string, unknown> }>(
        "select id, actor_name, metadata from client_activity_log order by metadata->>'item_id'",
    );
    assert.deepEqual(tickEvents.map(event => event.metadata.item_id), [uuid(1), uuid(4)]);
    for (const event of tickEvents) {
        assert.equal(event.actor_name, 'Guided setup');
        assert.deepEqual(event.metadata, {
            item_id: event.metadata.item_id, title: 'Connect Google Analytics 4', previous_status: 'todo',
            source_connection: 'ga4', match: 'legacy_title', ticked_at: event.metadata.ticked_at,
        });
        assert.ok(Number.isFinite(Date.parse(String(event.metadata.ticked_at))));
    }
    assert.equal((await applyAutoTicks(admin, scope)).ticked, 0);

    // Linking a previously ticked item prevents undo, even if its timestamp is unchanged.
    await db.query('update marketing_plan_items set task_id = $1 where id = $2', [uuid(99), uuid(4)]);
    const expected = [{ itemId: uuid(1), eventId: tickEvents[0].id, restoredStatus: 'todo' }];
    assert.deepEqual(await previewAutoTickUndo(admin, { ...scope, since: '2099-01-01T00:00:00Z' }), []);
    assert.deepEqual(await previewAutoTickUndo(admin, scope), expected);
    assert.deepEqual(writes, [tickType, tickType]);
    assert.deepEqual(await undoAutoTicks(admin, scope), expected);
    assert.deepEqual(await undoAutoTicks(admin, scope), []);
    assert.deepEqual(writes, [tickType, tickType, undoType]);
    const { rows: undoEvents } = await db.query('select metadata from client_activity_log where event_type = $1', [undoType]);
    assert.deepEqual(undoEvents, [{ metadata: { item_id: uuid(1), restored_status: 'todo', undo_of: tickEvents[0].id } }]);
    const { rows } = await db.query<{ status: string }>('select status from marketing_plan_items order by id');
    assert.deepEqual(rows.map(row => row.status), ['todo', 'todo', 'done', 'done', 'done', 'ignored', 'todo']);
});

test('a rejected audit insert restores the previous item state', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await fixture(db);
    const { admin, writes } = fakeAdmin(db, async () => {}, () => true);
    const before = await db.query('select status, updated_at from marketing_plan_items order by id');
    await assert.rejects(applyAutoTicks(admin, scope), /audit/i);
    assert.deepEqual((await db.query('select status, updated_at from marketing_plan_items order by id')).rows, before.rows);
    assert.deepEqual(writes, []);
});

test('the documented undo SQL restores only the previewed items and writes one undo per tick', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await fixture(db);
    const { admin } = fakeAdmin(db, async () => {}, () => false);
    assert.equal((await applyAutoTicks(admin, scope)).ticked, 4);
    await db.query('update marketing_plan_items set task_id = $1 where id = $2', [uuid(99), uuid(2)]);
    await db.query("update marketing_plan_items set updated_at = '2099-01-01' where id = $1", [uuid(3)]);
    await db.query("update marketing_plan_items set status = 'ignored' where id = $1", [uuid(4)]);
    const [candidate] = await previewAutoTickUndo(admin, scope);
    assert.equal(candidate.itemId, uuid(1));

    const docs = readFileSync(new URL('../../docs/guided-setup-auto-tick.md', import.meta.url), 'utf8');
    const sql = docs.match(/```sql\n([\s\S]*?)\n```/)?.[1]
        .replace('00000000-0000-0000-0000-000000000001', scope.organizationId)
        .replace('00000000-0000-0000-0000-000000000002', scope.clientId);
    assert.ok(sql);
    assert.deepEqual((await db.query(sql)).rows, [{
        metadata: { item_id: candidate.itemId, restored_status: 'todo', undo_of: candidate.eventId },
    }]);
    assert.deepEqual((await db.query(sql)).rows, []);
    assert.deepEqual(await undoAutoTicks(admin, scope), []);
    const { rows } = await db.query<{ status: string }>('select status from marketing_plan_items order by id');
    assert.deepEqual(rows.map(row => row.status), ['todo', 'done', 'done', 'ignored', 'done', 'ignored', 'todo']);
});
