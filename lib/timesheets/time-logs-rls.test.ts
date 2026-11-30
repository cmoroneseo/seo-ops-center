import assert, { AssertionError } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { knownFailure } from '../test-support/known-failure';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const init = read('migrations/001_init_seo_ops_schema.sql');
const bot = read('migrations/113_bot_time_api.sql');
const pause = read('migrations/127_bot_timer_pause.sql');

function extract(sql: string, pattern: RegExp) {
    const statement = sql.match(pattern)?.[0];
    assert.ok(statement, `missing SQL statement: ${pattern}`);
    return statement;
}

const timeLogsPolicy = /create policy "Org members can manage time_logs"\s+on public\.time_logs\b[^;]+;/i;
const orgId = '11111111-1111-4111-8111-111111111111';
const otherOrgId = '22222222-2222-4222-8222-222222222222';
const timerOwner = '33333333-3333-4333-8333-333333333333';
const member = '44444444-4444-4444-8444-444444444444';
const viewer = '55555555-5555-4555-8555-555555555555';
const botKeyId = '66666666-6666-4666-8666-666666666666';
const operationId = '77777777-7777-4777-8777-777777777777';

async function database(t: TestContext) {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        create role authenticated nologin;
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
            ('${orgId}', '${timerOwner}', 'owner'),
            ('${orgId}', '${member}', 'member'),
            ('${orgId}', '${viewer}', 'viewer');
        insert into public.time_logs values
            (1, '${orgId}', '${timerOwner}', '${botKeyId}', '${operationId}', 'in_progress', 0, 0, '2026-11-17T18:00:00Z'),
            (2, '${otherOrgId}', '${timerOwner}', '${botKeyId}', '${operationId}', 'in_progress', 0, 0, '2026-11-17T18:00:00Z');
        grant select, insert, update, delete on public.time_logs to authenticated;
        alter table public.time_logs enable row level security;
    `);
    await db.exec(extract(init, /create or replace function get_user_org_ids\(\)[\s\S]*?\$\$ language sql security definer;/i));
    await db.exec(extract(init, timeLogsPolicy));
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

test('schema.sql mirrors the time_logs policy from migration 001', () => {
    assert.equal(extract(read('schema.sql'), timeLogsPolicy), extract(init, timeLogsPolicy));
});

test('RLS prevents an authenticated member from updating a time log in another organization', async t => {
    const db = await database(t);
    assert.deepEqual((await db.query('select id, organization_id from public.time_logs where id=2')).rows,
        [{ id: 2, organization_id: otherOrgId }]);
    await authenticate(db, member);
    assert.deepEqual((await db.query('select id from public.time_logs order by id')).rows, [{ id: 1 }]);
    const result = await db.query('update public.time_logs set hours=1 where id=2 returning id');
    assert.deepEqual(result.rows, []);
    assert.equal(result.affectedRows, 0);
});

test('the bot attribution trigger prevents an authenticated owner from clearing either attribution field', async t => {
    const db = await database(t);
    await authenticate(db, timerOwner);
    assert.deepEqual((await db.query('select id from public.time_logs order by id')).rows, [{ id: 1 }]);
    for (const field of ['bot_key_id', 'bot_operation_id']) {
        await assert.rejects(db.query(`update public.time_logs set ${field}=null where id=1`),
            { code: '42501', message: 'bot attribution is server-controlled' });
    }
    assert.deepEqual((await db.query('select bot_key_id, bot_operation_id from public.time_logs where id=1')).rows,
        [{ bot_key_id: botKeyId, bot_operation_id: operationId }]);
});

// Invariant T6 / T7 / T14 / S4, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
// Audit the active write policy in the catalog at the authorization boundary.
knownFailure('organization membership alone does not authorize bot timer updates and deletions', {
    invariant: 'T6 / T7 / T14 / S4',
    reason: 'the ALL policy uses only organization membership, including viewers, and the trigger guards attribution columns only',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'organization-only timer write policy'
        && error.actual === true && error.expected === false,
}, async t => {
    const db = await database(t);
    const { rows } = await db.query<{ cmd: string; roles: string[]; qual: string; with_check: string }>(
        "select cmd, roles, qual, with_check from pg_policies where schemaname='public' and tablename='time_logs'");
    // PostgreSQL deparses IN (SELECT ...) as = ANY (SELECT ...) in some releases.
    const orgOnly = /^\s*\(organization_id\s*(?:in|=\s*any)\s*\(\s*select (?:public\.)?get_user_org_ids\(\)\s*(?:as get_user_org_ids)?\s*\)\)\s*$/i;
    const orgOnlyWrite = rows.some(policy => policy.cmd === 'ALL' && policy.roles.includes('public')
        && orgOnly.test(policy.qual) && orgOnly.test(policy.with_check));

    await authenticate(db, viewer);
    assert.deepEqual((await db.query('select get_user_org_ids() as org')).rows, [{ org: orgId }]);
    assert.equal(orgOnlyWrite, false, 'organization-only timer write policy');
});
