import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const schema = read('schema.sql');
const migration = read('migrations/196_seo_catchup_plan_status.sql');
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [org, client, owner, member, viewer, balance] = [1, 2, 3, 4, 5, 6].map(id);

test('196 adds plan notice columns and a staff-only plan writer', async t => {
    assert.ok(schema.includes(migration));
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth;
        create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
        create function public.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
        create table organizations(id uuid primary key);
        create table users(id uuid primary key);
        create table organization_members(user_id uuid, organization_id uuid, role text);
        create function public.get_user_org_ids() returns setof uuid language sql security definer as
            $$ select organization_id from organization_members where user_id = auth.uid() $$;
        create table clients(id uuid primary key, organization_id uuid, seo_hours numeric,
            engagement_model text, campaign_total_hours numeric, campaign_start date, campaign_end date);
        create table deliverable_commitments(id uuid primary key);
        create table notifications(id uuid default gen_random_uuid() primary key, type text, entity_type text);
        alter table notifications add constraint notifications_type_check check (type in ('task_assigned'));
        alter table notifications add constraint notifications_entity_type_check check (entity_type in ('task'));
        ${schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS public.client_activity_log'), schema.indexOf('-- 15. Team Bonus'))}
        insert into organizations values ('${org}');
        insert into users values ('${owner}'), ('${member}'), ('${viewer}');
        insert into organization_members values ('${owner}','${org}','owner'), ('${member}','${org}','member'), ('${viewer}','${org}','viewer');
        insert into clients(id, organization_id) values ('${client}','${org}');
    `);
    await db.exec(read('migrations/194_change_log_effective_date_approval.sql'));
    await db.exec(read('migrations/195_seo_catchup_balances.sql'));
    await db.exec(migration);
    await db.exec('grant select, insert, update, delete on all tables in schema public to authenticated, service_role');
    await db.exec(`set role service_role;
        insert into seo_catchup_balances(id, organization_id, client_id, period_start, period_end, opening_hours)
        values ('${balance}', '${org}', '${client}', '2026-07-10', '2026-11-30', 12.24)`);
    await db.query('select update_seo_catchup_plan($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [org, client, member, 'Member', balance, 'set_plan', '2027-01', '2027-03', null]);
    assert.deepEqual((await db.query('select plan_start_month, target_month, status from seo_catchup_balances')).rows,
        [{ plan_start_month: '2027-01', target_month: '2027-03', status: 'catching_up' }]);
    await assert.rejects(db.query('select update_seo_catchup_plan($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [org, client, viewer, 'Viewer', balance, 'close', null, null, 'Done']), /staff/);
    await assert.rejects(db.query('select update_seo_catchup_plan($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [org, client, member, 'Member', balance, 'close', null, null, '  ']), /reason/);
    await db.query('select update_seo_catchup_plan($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [org, client, member, 'Member', balance, 'close', null, null, 'Hours recovered another way']);
    assert.equal((await db.query("select status, closed_reason from seo_catchup_balances")).rows[0].status, 'closed');
    await db.exec(`insert into notifications(type, entity_type) values ('catchup_back_on_track', 'catchup_balance')`);
    await db.exec(`set role authenticated`);
    await assert.rejects(db.query('select update_seo_catchup_plan($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [org, client, owner, 'Owner', balance, 'set_plan', '2027-01', '2027-04', null]), /permission denied/);
});
