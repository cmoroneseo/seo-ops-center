import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = readFileSync(new URL('../../migrations/194_change_log_effective_date_approval.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
const org = '11111111-1111-4111-8111-111111111111';
const client = '22222222-2222-4222-8222-222222222222';
const owner = '33333333-3333-4333-8333-333333333333';
const member = '44444444-4444-4444-8444-444444444444';
const viewer = '55555555-5555-4555-8555-555555555555';
const other = '66666666-6666-4666-8666-666666666666';

test('194 applies to the existing change log and secures scope changes', async t => {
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
        create table public.organizations(id uuid primary key);
        create table public.users(id uuid primary key);
        create table public.organization_members(user_id uuid, organization_id uuid, role text);
        create function public.get_user_org_ids() returns setof uuid language sql security definer as
            $$ select organization_id from public.organization_members where user_id = auth.uid() $$;
        create table public.clients(id uuid primary key, organization_id uuid, seo_hours numeric,
            blogs_due_per_month numeric, setup_scope jsonb, status text, name text, logo_url text, domain text, launch_date date);
        create function public.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
        ${schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS public.client_activity_log'), schema.indexOf('-- 15. Team Bonus'))}
        alter table public.client_change_log enable row level security;
        create policy "Org members can manage client_change_log" on public.client_change_log for all
            using (organization_id in (select get_user_org_ids()));
        ${schema.slice(schema.indexOf('create or replace function public.log_client_change()'), schema.indexOf('for each row execute procedure public.log_client_change();') + 'for each row execute procedure public.log_client_change();'.length)}
        insert into organizations values ('${org}');
        insert into users values ('${owner}'), ('${member}'), ('${viewer}');
        insert into organization_members values ('${owner}','${org}','owner'), ('${viewer}','${org}','viewer'), ('${member}','${org}','member');
        insert into clients(id, organization_id, seo_hours) values ('${client}','${org}',1), ('${other}','${org}',1);
        insert into client_change_log(organization_id, client_id, effective_date) values ('${org}', '${other}', '2025-01-03');
        grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
    `);
    await db.exec(migration);
    const one = async (sql: string) => (await db.query(sql)).rows[0];
    assert.deepEqual(await one(`select status, approval_url, activity_log_id, applied_at, effective_date_updated_at,
        effective_date_updated_by, effective_date::text from client_change_log`), {
        status: 'applied', approval_url: null, activity_log_id: null, applied_at: null,
        effective_date_updated_at: null, effective_date_updated_by: null, effective_date: '2025-01-03',
    });
    await assert.rejects(db.exec("update client_change_log set status = 'pending'"), /check constraint/);
    await assert.rejects(db.exec("update client_change_log set approval_url = 'javascript:alert(1)'"), /check constraint/);
    await db.exec("update client_change_log set status = 'scheduled', approval_url = 'http://example.com'; update client_change_log set status = 'cancelled'");

    // Force current_date to differ from PT at every possible time of day.
    await db.exec(`
        select set_config('TimeZone', case when extract(hour from timezone('America/Los_Angeles', now())) < 4
            then 'Etc/GMT+12' else 'Etc/GMT-14' end, false);
        set test.uid = '${member}';
        update clients set seo_hours = 3 where id = '${client}';
        set app.suppress_change_log = 'on';
        update clients set blogs_due_per_month = 2 where id = '${client}';
        set app.suppress_change_log = 'off';
    `);
    assert.deepEqual((await db.query(`select effective_date = timezone('America/Los_Angeles', now())::date as pt,
        effective_date <> current_date as differs, status, applied_at is not null as applied, changed_by_id
        from client_change_log where client_id = '${client}'`)).rows,
    [{ pt: true, differs: true, status: 'applied', applied: true, changed_by_id: member }]);

    await db.exec(`set role authenticated; set test.uid = '${viewer}'`);
    assert.deepEqual(await one('select count(*)::int as count from client_change_log'), { count: 2 });
    await assert.rejects(db.exec(`insert into client_change_log(organization_id,client_id) values ('${org}','${client}')`), /row-level security/);
    assert.equal((await db.query("update client_change_log set notes = 'viewer'")).affectedRows, 0);
    assert.equal((await db.query('delete from client_change_log')).affectedRows, 0);
    await assert.rejects(db.exec(`update clients set seo_hours = 7 where id = '${client}'`), /Only staff/);
    await assert.rejects(db.exec('select record_scope_change(null,null,null,null,null,null,null,null,null)'), /permission denied/);
    await db.exec(`set test.uid = '${member}'`);
    assert.equal((await db.query("update client_change_log set notes = 'staff'")).affectedRows, 1);
    await assert.rejects(db.exec("update client_change_log set effective_date = '2020-01-01'"), /row-level security/);
    await db.exec(`reset test.uid; set role service_role`);

    const today = "timezone('America/Los_Angeles', now())::date";
    const record = (actor: string, target: string, entry: string | null, date: string, metadata: object, reason: string | null = null, edit: object | null = null) =>
        db.query<{ result: { changeLogId: string; activityLogId: string; approvalUrl: string | null } }>(
            `select record_scope_change($1,$2,$3,'Staff',$4,${date},$5,$6,$7) as result`,
            [org, target, actor, entry, metadata, reason, edit],
        ).then(result => result.rows[0].result);
    const approvalUrl = 'https://example.com/approved';
    const amendment = await record(member, client, null, today, { newSeoHours: 3, approvalUrl, note: 'Approved' });
    const id = amendment.changeLogId;
    await assert.rejects(record(member, other, id, today, {}, 'Wrong client'), /not found/);
    await assert.rejects(record(member, client, id, "'2025-07-10'", {}, 'Backdate'), /owner/);
    await assert.rejects(record(viewer, client, id, today, {}, 'Viewer'), /Only staff/);
    const corrected = await record(owner, client, id, "'2025-07-10'", {}, 'Original approval');
    assert.equal(corrected.approvalUrl, approvalUrl);
    await assert.rejects(record(member, client, id, today, {}, 'Move to today'), /owner/);
    assert.deepEqual(await one(`select activity_log_id, effective_date::text, effective_date_updated_by,
        effective_date_updated_at is not null as audited from client_change_log where id = '${id}'`), {
        activity_log_id: amendment.activityLogId, effective_date: '2025-07-10', effective_date_updated_by: owner, audited: true,
    });
    assert.deepEqual(await one(`select event_type, actor_id, metadata->>'reason' as reason, metadata->>'changeLogId' as id,
        metadata->>'previousEffectiveDate' = (${today})::text as previous, metadata->>'newEffectiveDate' as date,
        metadata->>'approvalUrl' as approval from client_activity_log where id = '${corrected.activityLogId}'`), {
        event_type: 'retainer.effective_date_corrected', actor_id: owner, id, previous: true,
        date: '2025-07-10', approval: approvalUrl, reason: 'Original approval',
    });
    assert.equal((await record(owner, client, id, today, { approvalUrl: null }, 'Remove link')).approvalUrl, null);
    const edit = { name: 'Pilot', status: 'active' };
    const hours = { oldSeoHours: 3, newSeoHours: 4, newBlogsPerMonth: 1 };
    await assert.rejects(record(member, client, null, "'2025-01-01'", hours, null, edit), /owner/);
    await assert.rejects(record(owner, client, null, today, { ...hours, approvalUrl: 'invalid' }, null, edit), /check constraint/);
    assert.deepEqual(await one(`select seo_hours::int as hours from clients where id = '${client}'`), { hours: 3 });
    assert.deepEqual(await one('select count(*)::int as count from client_activity_log'), { count: 3 });
    const saved = await record(owner, client, null, "'2025-07-11'", { ...hours, approvalUrl }, null, edit);
    assert.deepEqual(await one(`select c.changed_by_id, c.effective_date::text, a.event_type, a.metadata->>'approvalUrl' as url,
        a.metadata->>'effectiveDate' as date from client_change_log c join client_activity_log a on a.id=c.activity_log_id
        where c.id='${saved.changeLogId}'`), {
        changed_by_id: owner, effective_date: '2025-07-11', event_type: 'retainer.amended', url: approvalUrl, date: '2025-07-11',
    });
    await assert.rejects(record(owner, client, null, today, hours, null, edit), /Reload/);
    await db.exec(`delete from client_activity_log where id = '${saved.activityLogId}'`);
    assert.deepEqual(await one(`select activity_log_id from client_change_log where id='${saved.changeLogId}'`), { activity_log_id: null });
});
