import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const schema = read('schema.sql');
const migration = read('migrations/195_seo_catchup_balances.sql');
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [org, client, other, owner, member, viewer, balance, entry] = [1,2,3,4,5,6,7,8].map(id);

test('194 and 195 apply together, enforce staff access and commit ledger events atomically', async t => {
    assert.ok(schema.includes(migration));
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        create role anon;
        create role authenticated;
        create role service_role bypassrls;
        create schema auth;
        create function auth.uid() returns uuid language sql as
            $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
        grant usage on schema auth to authenticated;
        create function public.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
        create table organizations(id uuid primary key);
        create table users(id uuid primary key);
        create table organization_members(user_id uuid, organization_id uuid, role text);
        create function public.get_user_org_ids() returns setof uuid language sql security definer as
            $$ select organization_id from organization_members where user_id = auth.uid() $$;
        create table clients(id uuid primary key, organization_id uuid, seo_hours numeric,
            engagement_model text, campaign_total_hours numeric, campaign_start date, campaign_end date);
        create table deliverable_commitments(id uuid primary key);
        ${schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS public.client_activity_log'), schema.indexOf('-- 15. Team Bonus'))}
        alter table client_change_log enable row level security;
        insert into organizations values ('${org}');
        insert into users values ('${owner}'), ('${member}'), ('${viewer}');
        insert into organization_members values ('${owner}','${org}','owner'), ('${viewer}','${org}','viewer'), ('${member}','${org}','member');
        insert into clients(id, organization_id, seo_hours) values ('${client}','${org}',3), ('${other}','${org}',1);
        insert into client_change_log(id,organization_id,client_id,prev_seo_hours,new_seo_hours,effective_date)
            values ('${entry}','${org}','${client}',1,3,'2026-07-10');
        grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    `);
    await db.exec(read('migrations/194_change_log_effective_date_approval.sql'));
    await db.exec(migration);
    // Exercise RLS even on installations with broad default table privileges.
    await db.exec('grant update, delete on seo_catchup_adjustments to authenticated');
    const create = `insert into seo_catchup_balances(id, organization_id, client_id, period_start, period_end, opening_hours)
        values ('${balance}', '${org}', '${client}', '2026-07-10', '2026-11-30', 12.49)`;
    const adjust = (target = client, delta = -0.25, reason = 'Basecamp') =>
        `insert into seo_catchup_adjustments(organization_id,balance_id,client_id,hours_delta,reason,created_by)
         values ('${org}','${balance}','${target}',${delta},'${reason}',auth.uid())`;
    const rows = async (table: string) => (await db.query('select * from ' + table)).rows.length;
    const immutable = async () => {
        assert.equal((await db.query("update seo_catchup_adjustments set reason='edited'")).affectedRows, 0);
        assert.equal((await db.query('delete from seo_catchup_adjustments')).affectedRows, 0);
    };
    await db.exec(`set role authenticated; set test.uid = '${owner}'`);
    await db.exec(create);
    assert.equal(await rows('seo_catchup_balances'), 1);
    for (const assignment of ["unit='days'", "status='pending'", "period_end='2026-07-09'", 'opening_hours=-1']) {
        await assert.rejects(db.exec('update seo_catchup_balances set ' + assignment), /check constraint/);
    }
    assert.equal((await db.query("update seo_catchup_balances set status='behind_pace'")).affectedRows, 1);
    await assert.rejects(db.exec(adjust(client, 0)), /check constraint/);
    await assert.rejects(db.exec(adjust(client, 1, '  ')), /check constraint/);
    await db.exec(adjust());
    assert.equal(await rows('seo_catchup_adjustments'), 1);
    await immutable();
    await db.exec(`set test.uid = '${viewer}'`);
    assert.equal(await rows('seo_catchup_balances'), 0);
    assert.equal(await rows('seo_catchup_adjustments'), 0);
    await assert.rejects(db.exec(create), /row-level security/);
    await assert.rejects(db.exec(adjust()), /row-level security/);
    assert.equal((await db.query('update seo_catchup_balances set opening_hours=0')).affectedRows, 0);
    assert.equal((await db.query('delete from seo_catchup_balances')).affectedRows, 0);
    await immutable();
    await db.exec(`set test.uid = '${member}'`);
    await assert.rejects(db.exec(create), /row-level security/);
    assert.equal(await rows('seo_catchup_balances'), 1);
    assert.equal((await db.query("update seo_catchup_balances set status='catching_up'")).affectedRows, 1);
    assert.equal((await db.query('delete from seo_catchup_balances')).affectedRows, 0);
    await assert.rejects(db.exec(adjust(other)), /row-level security/);
    await db.exec(adjust());
    assert.equal(await rows('seo_catchup_adjustments'), 2);
    await immutable();
    await assert.rejects(db.exec('select record_seo_catchup(null,null,null,null,null,null,null)'), /permission denied/);
    await db.exec(`set test.uid = '${owner}'; delete from seo_catchup_balances; set role service_role`);

    const opening = { changeLogId: entry, periodStart: '2026-07-10', periodEnd: '2026-11-30',
        openingHours: 12.49, ruleSnapshot: { prevHours: 1, newHours: 3 } };
    const adjustment = { hoursDelta: -0.25, reason: 'Basecamp', adjustmentMonth: '2026-08' };
    const write = (actor: string, target: string, existing: string | null, delta = adjustment) =>
        db.query<{ result: string }>('select record_seo_catchup($1,$2,$3,$4,$5,$6,$7) as result',
            [org, target, actor, 'Staff', existing, existing ? null : opening, delta]);
    await assert.rejects(write(member, client, null), /owner/);
    await assert.rejects(write(owner, other, null), /change/i);
    await assert.rejects(write(owner, client, null, { ...adjustment, reason: '' }), /check constraint/);
    assert.equal(await rows('seo_catchup_balances'), 0);
    assert.equal(await rows('client_activity_log'), 0);
    const created = (await write(owner, client, null)).rows[0].result;
    await assert.rejects(write(owner, client, null), /duplicate|already/i);
    await assert.rejects(write(viewer, client, created), /staff/);
    await assert.rejects(write(member, other, created), /balance/i);
    await write(member, client, created);
    assert.deepEqual((await db.query('select approved_by, approved_at is not null as approved from seo_catchup_balances')).rows,
        [{ approved_by: owner, approved: true }]);
    assert.equal(await rows('seo_catchup_adjustments'), 2);
    await db.exec(`set role authenticated; set test.uid = '${member}'`);
    assert.deepEqual((await db.query('select event_type from client_activity_log order by event_type')).rows,
        ['catchup.adjusted', 'catchup.adjusted', 'catchup.created'].map(event_type => ({ event_type })));
    await db.exec(`set test.uid = '${viewer}'`);
    assert.equal(await rows('client_activity_log'), 0);
});
