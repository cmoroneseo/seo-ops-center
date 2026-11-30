import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const init = read('migrations/001_init_seo_ops_schema.sql');
const rlsFix = read('migrations/002_fix_rls_policies.sql');
const bot = read('migrations/113_bot_time_api.sql');
const pause = read('migrations/127_bot_timer_pause.sql');
const ownerWrites = read('migrations/152_time_logs_owner_writes.sql');

function extract(sql: string, pattern: RegExp) {
    const statement = sql.match(pattern)?.[0];
    assert.ok(statement, `missing SQL statement: ${pattern}`);
    return statement;
}

const timeLogsPolicy = /create policy "Org members can manage time_logs"\s+on public\.time_logs\b[^;]+;/i;
// Everything between BEGIN and COMMIT, the part of migration 152 that runs.
const ownerWritesBody = /^BEGIN;[\s\S]*?^COMMIT;$/m;

const orgId = '11111111-1111-4111-8111-111111111111';
const otherOrgId = '22222222-2222-4222-8222-222222222222';
const botKeyId = '66666666-6666-4666-8666-666666666666';
const operationId = '77777777-7777-4777-8777-777777777777';

type Role = 'owner' | 'admin' | 'member' | 'viewer';
const actors: Record<string, { id: string; role: Role }> = {
    owner: { id: '33333333-3333-4333-8333-333333333333', role: 'owner' },
    admin: { id: '88888888-8888-4888-8888-888888888888', role: 'admin' },
    member: { id: '44444444-4444-4444-8444-444444444444', role: 'member' },
    teammate: { id: '99999999-9999-4999-8999-999999999999', role: 'member' },
    viewer: { id: '55555555-5555-4555-8555-555555555555', role: 'viewer' },
};
const formerMember = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

interface Row { id: number; org: string; user: string; bot: boolean }
const rows: Row[] = [
    { id: 1, org: orgId, user: actors.owner.id, bot: true },
    { id: 2, org: otherOrgId, user: actors.owner.id, bot: true },
    { id: 3, org: orgId, user: actors.owner.id, bot: false },
    { id: 4, org: orgId, user: actors.admin.id, bot: false },
    { id: 5, org: orgId, user: actors.member.id, bot: false },
    { id: 6, org: orgId, user: actors.teammate.id, bot: false },
    { id: 7, org: orgId, user: actors.viewer.id, bot: false },
    // A bot timer on a member's row, and an imported entry from someone who left.
    { id: 8, org: orgId, user: actors.member.id, bot: true },
    { id: 9, org: orgId, user: formerMember, bot: false },
    { id: 10, org: otherOrgId, user: actors.member.id, bot: false },
];

/** The intended rule, written independently of the SQL. */
function mayWrite(actor: { id: string; role: Role }, row: Row) {
    if (row.org !== orgId) return false;
    if (actor.role === 'owner' || actor.role === 'admin') return true;
    return row.user === actor.id && !row.bot;
}

async function database(t: TestContext, { applyOwnerWrites = true } = {}) {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        create role authenticated nologin;
        create role anon nologin;
        create role test_login login;
        grant authenticated to test_login;
        create schema auth;
        create function auth.uid() returns uuid language sql stable as $$
            select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
        $$;
        create function auth.role() returns text language sql stable as $$
            select current_setting('request.jwt.claim.role', true)
        $$;
        grant usage on schema auth, public to authenticated;
        create table public.organizations (id uuid primary key);
        create table public.organization_members (
            organization_id uuid not null references public.organizations,
            user_id uuid not null,
            role text not null
        );
        create table public.time_logs (
            id integer primary key,
            organization_id uuid not null references public.organizations,
            user_id uuid not null,
            bot_key_id uuid,
            bot_operation_id uuid,
            status text not null,
            hours numeric not null,
            elapsed_seconds integer not null,
            timer_started_at timestamptz
        );
        insert into public.organizations values ('${orgId}'), ('${otherOrgId}');
        insert into public.organization_members values
            ${Object.values(actors).map(a => `('${orgId}', '${a.id}', '${a.role}')`).join(',\n')};
        insert into public.time_logs values
            ${rows.map(r => `(${r.id}, '${r.org}', '${r.user}', ${r.bot ? `'${botKeyId}', '${operationId}'` : 'null, null'}, '${r.bot ? 'in_progress' : 'logged'}', 0, 0, ${r.bot ? "'2026-11-17T18:00:00Z'" : 'null'})`).join(',\n')};
        grant select, insert, update, delete on public.time_logs to authenticated;
        alter table public.time_logs enable row level security;
    `);
    await db.exec(extract(init, /create or replace function get_user_org_ids\(\)[\s\S]*?\$\$ language sql security definer;/i));
    await db.exec(extract(rlsFix, /create or replace function public\.get_user_admin_org_ids\(\)[\s\S]*?\$\$ language sql security definer;/i));
    await db.exec(extract(init, timeLogsPolicy));
    if (applyOwnerWrites) await db.exec(extract(ownerWrites, ownerWritesBody));
    await db.exec(extract(pause, /alter table public\.time_logs\s+add constraint time_logs_status_check\b[^;]+;/i));
    await db.exec(extract(bot, /create or replace function public\.protect_bot_attribution\(\)[\s\S]*?end;\s*\$\$;/i));
    await db.exec(extract(bot, /create trigger protect_time_log_bot_attribution\b[^;]+;/i));
    return db;
}

async function authenticate(db: PGlite, user: string) {
    // The real attribution trigger exempts the postgres session user. SET ROLE
    // alone retains that session_user, so use a non-superuser login as well.
    await db.exec('set session authorization test_login; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false)", [user]);
    assert.deepEqual((await db.query('select current_user, session_user, auth.uid()')).rows, [
        { current_user: 'authenticated', session_user: 'test_login', uid: user },
    ]);
}

async function inRollback<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
    await db.exec('begin');
    try {
        return await fn();
    } finally {
        await db.exec('rollback');
    }
}

test('schema.sql carries migration 152 verbatim', () => {
    const statements = extract(ownerWrites, ownerWritesBody).replace(/^BEGIN;\n/, '').replace(/\nCOMMIT;$/, '').trim();
    assert.ok(read('schema.sql').includes(`-- Migration 152: Restrict time_logs writes to the entry owner.\n\n${statements}\n`));
});

test('migration 152 ships its rollback and is not a no-op', () => {
    assert.match(ownerWrites, /^-- Rollback:/m);
    assert.match(ownerWrites, /DROP POLICY IF EXISTS "Org members can manage time_logs" ON public\.time_logs;/);
});

test('RLS prevents an authenticated member from updating a time log in another organization', async t => {
    const db = await database(t);
    await authenticate(db, actors.owner.id);
    const result = await db.query('update public.time_logs set hours=1 where id=2 returning id');
    assert.deepEqual(result.rows, []);
    assert.equal(result.affectedRows, 0);
});

test('the bot attribution trigger prevents an authenticated owner from clearing either attribution field', async t => {
    const db = await database(t);
    await authenticate(db, actors.owner.id);
    for (const field of ['bot_key_id', 'bot_operation_id']) {
        await assert.rejects(db.query(`update public.time_logs set ${field}=null where id=1`),
            { code: '42501', message: 'bot attribution is server-controlled' });
    }
    assert.deepEqual((await db.query('select bot_key_id, bot_operation_id from public.time_logs where id=1')).rows,
        [{ bot_key_id: botKeyId, bot_operation_id: operationId }]);
});

// Invariant T6 / T7 / T14 / S4, see the step-one invariants report (INVARIANTS.md).
// Audit the active write policies in the catalog at the authorization boundary.
test('organization membership alone does not authorize bot timer updates and deletions', async t => {
    const db = await database(t);
    const { rows: policies } = await db.query<{ policyname: string; cmd: string; roles: string[]; qual: string | null; with_check: string | null }>(
        "select policyname, cmd, roles, qual, with_check from pg_policies where schemaname='public' and tablename='time_logs'");
    // PostgreSQL deparses IN (SELECT ...) as = ANY (SELECT ...) in some releases.
    const orgOnly = /^\s*\(organization_id\s*(?:in|=\s*any)\s*\(\s*select (?:public\.)?get_user_org_ids\(\)\s*(?:as get_user_org_ids)?\s*\)\)\s*$/i;
    const writes = policies.filter(policy => policy.cmd !== 'SELECT');
    assert.ok(writes.length > 0, 'time_logs has write policies');
    for (const policy of writes) {
        assert.deepEqual(policy.roles, ['authenticated'], `${policy.policyname} applies only to signed-in users`);
        for (const clause of [policy.qual, policy.with_check]) {
            assert.equal(clause !== null && orgOnly.test(clause), false, `${policy.policyname}: organization-only timer write policy`);
        }
    }
    // Exactly one permissive policy per write command keeps the rule in one place.
    assert.deepEqual(writes.map(policy => policy.cmd).sort(), ['DELETE', 'INSERT', 'UPDATE']);

    await authenticate(db, actors.viewer.id);
    assert.deepEqual((await db.query('select get_user_org_ids() as org')).rows, [{ org: orgId }]);
});

test('before migration 152 a viewer can delete a bot timer, which is the hole it closes', async t => {
    const db = await database(t, { applyOwnerWrites: false });
    await authenticate(db, actors.viewer.id);
    const result = await inRollback(db, () => db.query('delete from public.time_logs where id=1 returning id'));
    assert.deepEqual(result.rows, [{ id: 1 }]);
});

test('every organization member still reads every entry in the organization', async t => {
    const db = await database(t);
    for (const actor of Object.values(actors)) {
        await authenticate(db, actor.id);
        const visible = (await db.query<{ id: number }>('select id from public.time_logs order by id')).rows.map(r => r.id);
        assert.deepEqual(visible, rows.filter(r => r.org === orgId).map(r => r.id), `${actor.role} reads the organization's entries`);
    }
});

for (const command of ['update', 'delete'] as const) {
    test(`${command}: only the entry owner (human entries) or an owner/admin may write, for every actor and entry`, async t => {
        const db = await database(t);
        for (const [name, actor] of Object.entries(actors)) {
            await authenticate(db, actor.id);
            for (const row of rows) {
                const sql = command === 'update'
                    ? 'update public.time_logs set hours = hours + 1 where id = $1 returning id'
                    : 'delete from public.time_logs where id = $1 returning id';
                const result = await inRollback(db, () => db.query(sql, [row.id]));
                assert.equal(result.rows.length, mayWrite(actor, row) ? 1 : 0, `${name} ${command} entry ${row.id}`);
            }
        }
    });
}

test('time_log_write_allowed agrees with the policy for every actor and entry', async t => {
    const db = await database(t);
    for (const [name, actor] of Object.entries(actors)) {
        await authenticate(db, actor.id);
        for (const row of rows) {
            const { rows: [answer] } = await db.query<{ allowed: boolean }>(
                'select public.time_log_write_allowed($1, $2, $3) as allowed',
                [row.org, row.user, row.bot ? botKeyId : null]);
            assert.equal(answer.allowed, mayWrite(actor, row), `${name} entry ${row.id}`);
        }
    }
});

test('insert: every role may create its own entry and nobody may create one for someone else', async t => {
    const db = await database(t);
    let id = 100;
    for (const [name, actor] of Object.entries(actors)) {
        await authenticate(db, actor.id);
        const insert = (org: string, user: string) => inRollback(db, () => db.query(
            "insert into public.time_logs (id, organization_id, user_id, status, hours, elapsed_seconds) values ($1, $2, $3, 'logged', 1, 0) returning id",
            [id++, org, user]));
        assert.equal((await insert(orgId, actor.id)).rows.length, 1, `${name} logs own time`);
        for (const other of Object.values(actors).filter(a => a.id !== actor.id)) {
            await assert.rejects(insert(orgId, other.id), { code: '42501' }, `${name} cannot log time as ${other.role}`);
        }
        await assert.rejects(insert(otherOrgId, actor.id), { code: '42501' }, `${name} cannot log time in another organization`);
    }
});

test('a member cannot hand an own entry to someone else or move it to another organization', async t => {
    const db = await database(t);
    await authenticate(db, actors.member.id);
    await assert.rejects(inRollback(db, () => db.query('update public.time_logs set user_id = $1 where id = 5', [actors.teammate.id])), { code: '42501' });
    await assert.rejects(inRollback(db, () => db.query('update public.time_logs set organization_id = $1 where id = 5', [otherOrgId])), { code: '42501' });
});
