import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { GUIDED_SETUP_STEPS } from './steps.ts';

const sql = (name: string) => readFileSync(new URL(`../../migrations/${name}.sql`, import.meta.url), 'utf8');
const keywords = () => sql('166_client_keywords');
const progress = () => sql('167_client_setup_progress');
const tracking = sql('115_keyword_tracking');
const org = '11111111-1111-1111-1111-111111111111';
const otherOrg = '22222222-2222-2222-2222-222222222222';
const client = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const sameOrgClient = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const otherClient = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

function trackingFunction(name: string) {
    const start = tracking.indexOf(`create or replace function public.${name}(`);
    assert.notEqual(start, -1);
    const end = tracking.indexOf('\n$$;', start);
    assert.notEqual(end, -1);
    return tracking.slice(start, end + '\n$$;'.length);
}

async function database(t: TestContext) {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        create role anon;
        create role authenticated;
        create role service_role bypassrls;
        create table public.organizations (id uuid primary key);
        create table public.clients (id uuid primary key, organization_id uuid not null references public.organizations(id));
        create table public.users (id uuid primary key);
        create function public.get_user_org_ids() returns setof uuid language sql stable as $$
            select nullif(current_setting('test.org', true), '')::uuid
        $$;
        ${trackingFunction('normalize_tracker_query')}
        ${trackingFunction('guard_keyword_tracking_scope')}
        insert into organizations values ('${org}'), ('${otherOrg}');
        insert into clients values ('${client}', '${org}'), ('${sameOrgClient}', '${org}'), ('${otherClient}', '${otherOrg}');
    `);
    await db.exec(keywords());
    await db.exec(progress());
    return db;
}

test('migrations 166 and 167 are additive, mirrored, and have documented rollback SQL', () => {
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    for (const [migration, table] of [[keywords(), 'client_keywords'], [progress(), 'client_setup_progress']]) {
        const forward = migration.replace(/^--.*$/gm, '');
        assert.match(migration, /NOT applied to prod/i);
        assert.match(migration, new RegExp(`^-- drop table public\\.${table};$`, 'm'));
        assert.doesNotMatch(forward, /\bdrop\s+/i);
        assert.deepEqual([...forward.matchAll(/alter table\s+public\.(\w+)/gi)].map(match => match[1]), [table]);
        assert.ok(schema.includes(migration.trim()));
    }
});

test('client keywords enforce checks, normalize a unique key per client, and ignore repeat backfill inserts', async t => {
    const db = await database(t);
    await db.exec('set role service_role');
    const insert = (keyword: string, clientId = client) => db.query(
        'insert into client_keywords (organization_id, client_id, keyword, source) values ($1, $2, $3, $4) returning normalized_key',
        [org, clientId, keyword, 'backfill'],
    );
    assert.deepEqual((await insert('  Roof\t REPAIR  ')).rows, [{ normalized_key: 'roof repair' }]);
    await assert.rejects(insert('roof repair'), { code: '23505' });
    await insert('ROOF REPAIR', sameOrgClient);
    const repeat = await db.query(
        `insert into client_keywords (organization_id, client_id, keyword, source)
            values ($1, $2, 'Roof repair', 'backfill') on conflict (client_id, normalized_key) do nothing returning id`,
        [org, client],
    );
    assert.deepEqual(repeat.rows, []);
    assert.deepEqual((await db.query('select keyword, active, tags from client_keywords where client_id = $1', [client])).rows,
        [{ keyword: '  Roof\t REPAIR  ', active: true, tags: [] }]);

    for (const keyword of [' \t\n ', 'x'.repeat(501)]) {
        await assert.rejects(insert(keyword), { code: '23514' });
    }
    for (const invalid of [
        "intent = 'other'", "source = 'other'", "service = ' gutters '", "service = E'gutters\\t'", "location = ''",
        "location = repeat('x', 161)", 'priority = 0', 'priority = 6', "tags = array_fill('x'::text, array[21])",
    ]) {
        await assert.rejects(db.query(`update client_keywords set ${invalid} where client_id = $1`, [client]), { code: '23514' });
    }
    await db.query(`update client_keywords set intent = 'local', priority = 1, source = 'import',
        service = 'Gutter cleaning', location = 'Riverside', updated_at = '2000-01-01' where client_id = $1`, [client]);
    assert.deepEqual((await db.query(
        "select updated_at > '2000-01-01'::timestamptz as touched from client_keywords where client_id = $1", [client],
    )).rows, [{ touched: true }]);
});

test('setup progress checks all five step IDs and atomically applies skip, unskip, and dismiss', async t => {
    const db = await database(t);
    const update = (action: string, step: string | null = null) => db.query<{ skipped_steps: string[]; dismissed_at: Date | null }>(
        'select * from public.update_client_setup_progress($1, $2, $3, $4)', [client, org, action, step],
    );
    await db.exec('set role authenticated');
    await assert.rejects(update('skip', 'business-profile'), { code: '42501' });
    await db.exec('reset role; set role service_role');

    const steps = GUIDED_SETUP_STEPS.map(({ id }) => id);
    for (const step of steps) await update('skip', step);
    assert.deepEqual((await update('skip', steps[0])).rows[0].skipped_steps, steps);
    const dismissed = (await update('dismiss')).rows[0];
    assert.ok(dismissed.dismissed_at);
    assert.deepEqual(dismissed.skipped_steps, steps);
    assert.deepEqual((await update('unskip', steps[0])).rows[0], {
        skipped_steps: steps.slice(1), dismissed_at: dismissed.dismissed_at,
    });
    assert.deepEqual((await update('dismiss')).rows[0].dismissed_at, dismissed.dismissed_at);

    await assert.rejects(update('skip', 'unknown'), { code: '23514' });
    await assert.rejects(db.query('update client_setup_progress set skipped_steps = array[null::text]'), { code: '23514' });
    await assert.rejects(db.query("update client_setup_progress set skipped_steps = array[['business-profile']]"), { code: '23514' });
});

test('both tables isolate tenants, reject cross-org scope, and can roll back independently of existing tables', async t => {
    const db = await database(t);
    for (const [table, fields, values] of [
        ['client_keywords', ', keyword, source', ", 'Roof repair', 'manual'"],
        ['client_setup_progress', '', ''],
    ]) {
        const insert = (orgId: string, clientId: string) => db.query(
            `insert into public.${table} (organization_id, client_id${fields}) values ($1, $2${values})`, [orgId, clientId],
        );
        await db.exec(`reset role; set role authenticated; set test.org = '${otherOrg}'`);
        await insert(otherOrg, otherClient);
        await db.exec(`set test.org = '${org}'`);
        assert.deepEqual((await db.query(`select client_id from public.${table}`)).rows, []);
        await insert(org, client);
        assert.deepEqual((await db.query(`select client_id from public.${table}`)).rows, [{ client_id: client }]);
        assert.deepEqual((await db.query(`delete from public.${table} where client_id = $1 returning client_id`, [otherClient])).rows, []);
        await assert.rejects(insert(org, otherClient), { code: '23514' });
        await assert.rejects(insert(otherOrg, otherClient), { code: '42501' });
        await assert.rejects(db.query(`update public.${table} set client_id = $1 where client_id = $2`, [sameOrgClient, client]), { code: '23514' });
        await db.exec('reset role; set role anon');
        await assert.rejects(db.query(`select * from public.${table}`), { code: '42501' });
    }
    await db.exec('reset role');
    for (const migration of [progress(), keywords()]) {
        await db.exec(migration.split('-- Rollback:\n')[1].replace(/^-- /gm, ''));
    }
    assert.deepEqual((await db.query("select to_regclass('public.client_keywords') as keywords, to_regclass('public.client_setup_progress') as progress")).rows,
        [{ keywords: null, progress: null }]);
    assert.equal((await db.query('select id from public.clients')).rows.length, 3);
});
