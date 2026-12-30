import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const org = randomUUID();
const actor = randomUUID();
const base = { version: 1, hoursMode: 'committed', onboardingBudget: 'separate', contentPieces: 0 };
const monthly = { ...base, mode: 'monthly', contentPieces: 2 };
const articles = { id: 'a', type: 'articles', cadence: 'monthly', quantity: 2 };
const pages = { id: 'p', type: 'page_improvements', cadence: 'quarterly', quantity: 1 };
const gbp = { id: 'g', type: 'gbp_upkeep', cadence: 'one_time', quantity: 1 };
const plan = { ...base, mode: 'deliverables', deliverables: [articles, pages, gbp] };

test('193 tracks plan pieces alongside the original timeline and setup triggers', async t => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    t.after(() => db.close());
    const migration = (name: string) => readFileSync(new URL(`../../migrations/${name}.sql`, import.meta.url), 'utf8');
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    const sql = migration('193_deliverables_plan_tracking');
    assert.ok(schema.includes(sql.trim()));
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth;
        create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
        create table organizations (id uuid primary key);
        create table users (id uuid primary key, full_name text);
        create table organization_members (organization_id uuid, user_id uuid, role text);
        insert into organizations values ('${org}');
        insert into users (id) values ('${actor}');
        insert into organization_members values ('${org}', '${actor}', 'owner');
        create function get_user_org_ids() returns setof uuid language sql security definer as $$
            select organization_id from organization_members where user_id = auth.uid()
        $$;
        create table clients (
            id uuid primary key, organization_id uuid, name text, domain text, account_manager_id uuid,
            account_manager_name text, onboarding_date date, launch_date date, launch_date_override date,
            seo_hours numeric, engagement_model text, status text, tier integer, blogs_due_per_month integer,
            setup_scope jsonb, campaign_end date, campaign_total_hours numeric
        );
        create table tasks (id uuid primary key, organization_id uuid, client_id uuid);
        create table task_templates (id uuid primary key);
        create function uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
        ${schema.slice(schema.indexOf('create table public.deliverable_commitments ('), schema.indexOf('create index deliverable_commitments_client_idx'))}
        create table marketing_plans (id uuid default gen_random_uuid(), organization_id uuid, client_id uuid, title text, steps jsonb);
    `);
    for (const name of ['177_deliverable_client_settings', '178_deliverable_pieces_events', '192_deliverables_plan_mode']) {
        await db.exec(migration(name));
    }
    await db.exec(`create trigger clients_activate_setup after update of status, launch_date, setup_scope on clients
        for each row execute function activate_client_setup_scope()`);
    const create = async (scope: object, hours = 0) => {
        const id = randomUUID();
        await db.query(`select create_client_with_setup($1,$2,'Test',null,null,'2025-01-01',null,$3,$4,
            '[{"key":"start"}]', '[]')`, [id, org, hours, JSON.stringify(scope)]);
        return id;
    };
    const launch = (id: string) => db.query("update clients set status='active', launch_date='2025-02-01' where id=$1", [id]);
    const ensure = async (id: string, date = '2025-02-12') => (await db.query(`
        select p.*, contract_month_start::text as start_date, due_on::text as due_date
        from ensure_deliverables_plan_pieces($1,$2) p`, [id, date])).rows;
    const events = async (id: string) => (await db.query(`
        select * from deliverable_stage_events where client_id=$1 order by recorded_at, id`, [id])).rows;
    const ship = async (id: string, url: string | null, note: string | null = null) => (await db.query(
        'select * from mark_deliverable_piece_shipped($1,$2,$3)', [id, url, note])).rows[0];

    const legacy = await create(monthly, 10);
    await launch(legacy);
    const importPiece = () => db.query(`select apply_deliverable_import($1,$2,$3,'sheet','gid',$4,1,'2025-02-01','{}',$5,null,null)`,
        [org, legacy, actor, 'a'.repeat(64), JSON.stringify([{ title: 'Imported', stage: 'published', content_type: 'blog',
            contract_month_start: '2025-02-01', import_source_row: 2, import_raw: { col_I: '02/12/2025' } }])]);
    await db.exec(sql);
    await importPiece();
    await db.exec(sql);

    await t.test('imported published pieces survive replay without proof and cannot be edited by plan RPCs', async () => {
        const [row] = (await db.query('select * from deliverable_pieces')).rows;
        assert.equal(row.origin, 'import');
        assert.equal(row.stage, 'published');
        assert.equal(row.proof_url, null);
        assert.deepEqual(row.import_raw, { col_I: '02/12/2025' });
        await assert.rejects(ship(row.id as string, 'https://example.org'));
        await assert.rejects(db.query('select reopen_deliverable_piece($1)', [row.id]));
        await assert.rejects(db.query('select update_deliverable_plan_piece($1)', [row.id]));
        assert.deepEqual((await db.query('select * from deliverable_pieces')).rows, [row]);
        assert.deepEqual((await events(legacy)).map(e => e.kind), ['import_seed']);
    });

    await t.test('monthly and custom setup still activate without plan generation', async () => {
        for (const scope of [monthly, { ...base, mode: 'custom' }]) {
            const id = await create(scope, 10);
            await launch(id);
            assert.deepEqual(await ensure(id), []);
            assert.deepEqual((await db.query('select seo_hours::int, status, engagement_model from clients where id=$1', [id])).rows,
                [{ seo_hours: 10, status: 'active', engagement_model: scope.mode === 'monthly' ? 'Retainer' : 'Campaign' }]);
            assert.deepEqual((await db.query(`select is_active, quantity_per_month::int, title from deliverable_commitments
                where client_id=$1`, [id])).rows, scope.mode === 'monthly'
                ? [{ is_active: true, quantity_per_month: 2, title: 'Content pieces' }] : []);
        }
    });

    const manager = randomUUID();
    await db.query('insert into users (id) values ($1)', [manager]);
    const client = await create(plan);
    await db.query('update clients set account_manager_id=$1 where id=$2', [manager, client]);
    assert.deepEqual(await ensure(client), []);
    await launch(client);
    const edit = (scope: object) => db.query('update clients set setup_scope=$2 where id=$1', [client, JSON.stringify(scope)]);
    await db.exec('set role anon');
    await assert.rejects(ensure(client), /permission denied/);
    await db.exec('reset role; set role authenticated');
    const first = await ensure(client);
    const [article, second, page, upkeep] = first.map(row => String(row.id));
    await t.test('authenticated generation is stable across retries and respects period boundaries', async () => {
        assert.deepEqual(await ensure(client), first);
        assert.deepEqual(first.map(p => [p.plan_line_id, p.slot_index, p.period_key, p.title, p.start_date, p.due_date]), [
            ['a', 1, '2025-02', 'Articles #1', '2025-02-01', '2025-02-28'],
            ['a', 2, '2025-02', 'Articles #2', '2025-02-01', '2025-02-28'],
            ['p', 1, '2025-Q1', 'Page improvements', '2025-01-01', '2025-03-31'],
            ['g', 1, 'one_time', 'GBP upkeep', '2025-02-01', '2025-03-03'],
        ]);
        assert.ok(first.every(p => p.origin === 'app' && p.stage === 'brief' && p.created_by === actor));
        await assert.rejects(db.query("update deliverable_pieces set stage='published' where id=$1", [article]), /permission denied/);
        await db.exec('reset role');
        await db.query('update deliverable_commitments set due_day=12 where client_id=$1', [client]);
        const march = await ensure(client, '2025-03-31');
        assert.equal(march[0].due_date, '2025-03-12');
        assert.deepEqual(march.slice(2), first.slice(2));
        const april = await ensure(client, '2025-04-01');
        assert.equal(april[2].period_key, '2025-Q2');
        assert.equal(april[2].due_date, '2025-06-30');
        assert.deepEqual(april[3], first[3]);
    });

    await t.test('new slots default to the account manager and have due dates', () => {
        assert.ok(first.every(p => p.assignee_id === manager && p.due_date));
    });

    await t.test('all four definer RPCs reject callers outside the organization', async () => {
        await db.query('update organization_members set organization_id=$1', [randomUUID()]);
        try {
            await db.exec('set role authenticated');
            await assert.rejects(ensure(client), { code: '42501' });
            await assert.rejects(ship(article, 'https://example.org'), { code: '42501' });
            await assert.rejects(db.query('select update_deliverable_plan_piece($1)', [article]), { code: '42501' });
            await assert.rejects(db.query('select reopen_deliverable_piece($1)', [article]), { code: '42501' });
            assert.deepEqual((await db.query('select * from deliverable_pieces')).rows, []);
        } finally {
            await db.exec('reset role');
            await db.query('update organization_members set organization_id=$1', [org]);
        }
    });

    await t.test('viewers retain read access but cannot use any of the four write RPCs', async () => {
        await db.exec("update organization_members set role='viewer'; set role authenticated");
        try {
            assert.equal((await db.query('select id from deliverable_pieces where id=$1', [article])).rows.length, 1);
            await assert.rejects(ensure(client), { code: '42501' });
            await assert.rejects(db.query('select update_deliverable_plan_piece($1)', [article]), { code: '42501' });
            await assert.rejects(ship(article, 'https://example.org'), { code: '42501' });
            await assert.rejects(db.query('select reopen_deliverable_piece($1)', [article]), { code: '42501' });
        } finally {
            await db.exec("reset role; update organization_members set role='owner'");
        }
    });

    await t.test('proof is enforced on both the RPC and direct writes, with verified publication events', async () => {
        await assert.rejects(ship(article, null, 'Done'), /URL/);
        await assert.rejects(ship(page, 'not-a-url'), /URL/);
        await assert.rejects(ship(upkeep, null), /note/);
        await assert.rejects(ship(upkeep, null, ' 😃x '), /note/);
        await assert.rejects(db.query("update deliverable_pieces set stage='published' where id=$1", [second]), /proof/i);
        assert.deepEqual(await events(client), []);
        await db.exec('set role authenticated');
        const shipped = await ship(article, ' https://example.org/article ');
        assert.equal(shipped.stage, 'published');
        assert.equal(shipped.proof_url, 'https://example.org/article');
        assert.ok(shipped.shipped_at);
        assert.equal(shipped.shipped_by, actor);
        const note = 'Updated holiday hours & 2 posts';
        assert.equal((await ship(upkeep, null, note)).proof_note, note);
        await db.exec('reset role');
        const history = await events(client);
        assert.equal(history.length, 2);
        for (const event of history) {
            assert.equal(event.kind, 'publish_confirm');
            assert.equal(event.dates_verified, true);
            assert.equal(event.recorded_by, actor);
            assert.equal(event.from_stage, 'brief');
            assert.equal(event.to_stage, 'published');
            assert.equal(event.source, 'app');
            assert.ok(event.occurred_on);
            assert.equal(event.note, event.piece_id === article ? shipped.proof_url : note);
        }
    });

    await t.test('piece edits enforce task and assignee scope and support explicit clearing', async () => {
        const task = randomUUID();
        const other = randomUUID();
        await db.query('insert into tasks values ($1,$2,$3), ($4,$2,$5)', [task, org, client, other, legacy]);
        await assert.rejects(db.query('select update_deliverable_plan_piece($1,p_linked_task_id=>$2)', [second, other]), /task/i);
        await assert.rejects(db.query('select update_deliverable_plan_piece($1,$2)', [second, randomUUID()]), /assignee/i);
        const changed = (await db.query(`select assignee_id, due_on::text, title, notes, linked_task_id from
            update_deliverable_plan_piece($1,$2,false,'2025-02-14',false,' Revised ','Notes',$3)`, [second, actor, task])).rows[0];
        assert.deepEqual(changed, { assignee_id: actor, due_on: '2025-02-14', title: 'Revised', notes: 'Notes', linked_task_id: task });
        const cleared = (await db.query(`select assignee_id, due_on, title, notes, linked_task_id from
            update_deliverable_plan_piece($1,null,true,null,true,' ',null,null,true)`, [second])).rows[0];
        assert.deepEqual(cleared, { assignee_id: null, due_on: null, title: 'Revised', notes: 'Notes', linked_task_id: null });
        const retried = (await ensure(client)).find(p => p.id === second);
        assert.equal(retried?.assignee_id, null);
        assert.equal(retried?.due_on, null);
    });

    await t.test('reopen clears shipping attribution and records the transition', async () => {
        await assert.rejects(db.query("select reopen_deliverable_piece($1,'published')", [upkeep]));
        const reopened = (await db.query("select * from reopen_deliverable_piece($1,'draft','Fix hours')", [upkeep])).rows[0];
        assert.equal(reopened.stage, 'draft');
        assert.equal(reopened.shipped_at, null);
        assert.equal(reopened.shipped_by, null);
        const history = (await events(client)).filter(e => e.kind === 'stage');
        assert.equal(history.length, 1);
        assert.equal(history[0].from_stage, 'published');
        assert.equal(history[0].to_stage, 'draft');
        assert.equal(history[0].note, 'Fix hours');
        assert.equal(history[0].dates_verified, true);
    });

    await t.test('quantity edits, removal and switching back preserve pieces and audit history', async () => {
        const before = await ensure(client);
        const history = await events(client);
        await edit({ ...plan, deliverables: [{ ...articles, quantity: 3 }, pages, gbp] });
        const increased = await ensure(client);
        assert.equal(increased.length, 5);
        assert.equal(increased[2].slot_index, 3);
        assert.deepEqual(increased.filter(p => p.slot_index !== 3), before);
        for (const scope of [{ ...plan, deliverables: [{ ...articles, quantity: 1 }, pages, gbp] },
            { ...plan, deliverables: [pages, gbp] }, monthly]) {
            await edit(scope);
            assert.deepEqual(await ensure(client), increased);
            assert.deepEqual(await events(client), history);
        }
        assert.deepEqual((await db.query(`select id from deliverable_commitments where client_id=$1
            and is_active and custom_fields->>'deliverablesPlan'='true'`, [client])).rows, []);
        assert.deepEqual((await ensure(client, '2029-01-01')).map(p => p.id), [upkeep]);
    });

    const batch = async () => (await db.query('select generate_active_deliverables_plan_pieces() as generated')).rows[0].generated;
    await t.test('only service_role can execute the batch, and no API role can call the insert helper', async () => {
        for (const role of ['anon', 'authenticated', 'service_role']) {
            await db.exec(`set role ${role}`);
            try {
                await assert.rejects(db.query('select insert_deliverables_plan_pieces(null, current_date, null)'), { code: '42501' });
                if (role !== 'service_role') await assert.rejects(batch(), { code: '42501' });
            } finally {
                await db.exec('reset role');
            }
        }
        await db.exec("update organization_members set role='viewer'; set role authenticated");
        try {
            await assert.rejects(batch(), { code: '42501' });
        } finally {
            await db.exec("reset role; update organization_members set role='owner'");
        }
    });

    await t.test('service batch counts only missing slots across active Deliverables clients', async () => {
        const ids = [await create(plan), await create(plan)];
        const onboarding = await create(plan);
        for (const id of ids) await launch(id);
        await db.query('update clients set account_manager_id=$1 where id=any($2)', [manager, ids]);
        await db.query("update deliverable_commitments set due_day=9 where client_id=any($1) and cadence='monthly'", [ids]);
        await db.exec('set role service_role');
        try {
            const future = await db.query("select generate_active_deliverables_plan_pieces(current_date + 3650) as generated");
            assert.equal(future.rows[0].generated, 0);
            assert.equal(await batch(), 8);
            assert.equal(await batch(), 0);
        } finally {
            await db.exec('reset role');
        }
        const rows = (await db.query(`select client_id, created_by, assignee_id, due_on::text, plan_line_id
            from deliverable_pieces where commitment_id is not null and client_id <> $1`, [client])).rows;
        assert.equal(rows.length, 8);
        assert.ok(rows.every(p => p.created_by === null && p.assignee_id === manager && p.due_on));
        assert.ok(rows.filter(p => p.plan_line_id === 'a').every(p => String(p.due_on).endsWith('-09')));
        for (const id of ids) assert.equal(rows.filter(p => p.client_id === id).length, 4);
        assert.deepEqual(await ensure(onboarding), []);
        assert.equal((await db.query("select id from deliverable_pieces where origin='import' and client_id=$1", [legacy])).rows.length, 1);
    });

    await t.test('member, admin and owner can each generate, edit, ship and reopen', async () => {
        for (const role of ['member', 'admin', 'owner']) {
            const id = await create(plan);
            await launch(id);
            await db.query('update organization_members set role=$1', [role]);
            await db.exec('set role authenticated');
            try {
                const [p] = await ensure(id);
                const updated = await db.query("select title from update_deliverable_plan_piece($1,p_title=>'Edited')", [p.id]);
                assert.equal(updated.rows[0].title, 'Edited');
                assert.equal((await ship(String(p.id), 'https://example.org')).stage, 'published');
                assert.equal((await db.query('select stage from reopen_deliverable_piece($1)', [p.id])).rows[0].stage, 'draft');
            } finally {
                await db.exec("reset role; update organization_members set role='owner'");
            }
        }
    });

    await t.test('generation starts in the commitment month or quarter and stops at the current period', async () => {
        const id = await create(plan);
        await launch(id);
        await db.query("update deliverable_commitments set starts_on='2025-05-25' where client_id=$1", [id]);
        const { today, future } = (await db.query<{ today: string; future: string }>(
            'select current_date::text as today, (current_date + 3650)::text as future')).rows[0];
        assert.deepEqual(await ensure(id, '2025-03-31'), []);
        assert.deepEqual(await ensure(id, future), []);
        assert.deepEqual((await ensure(id, '2025-04-01')).map(p => p.period_key), ['2025-Q2']);
        const start = await ensure(id, '2025-05-01');
        assert.deepEqual(start.map(p => p.period_key), ['2025-05', '2025-05', '2025-Q2', 'one_time']);
        assert.equal((await ensure(id, '2025-06-01')).length, 4);
        assert.equal((await ensure(id, today)).length, 4);
        assert.deepEqual(await ensure(id, future), [start[3]]);
        await db.query("update deliverable_commitments set starts_on=current_date + 1 where client_id=$1", [id]);
        assert.deepEqual(await ensure(id, '2025-05-01'), start);
        assert.deepEqual(await ensure(id, '2025-07-01'), [start[3]]);
    });

    await t.test('one-time generation waits for the actual start day even inside the start month', async () => {
        const id = await create({ ...plan, deliverables: [gbp] });
        await launch(id);
        await db.query('update deliverable_commitments set starts_on=current_date + 1 where client_id=$1', [id]);
        const current = () => db.query('select id from ensure_deliverables_plan_pieces($1)', [id]);
        assert.deepEqual((await current()).rows, []);
        await db.query('update deliverable_commitments set starts_on=current_date where client_id=$1', [id]);
        assert.equal((await current()).rows.length, 1);
    });
});
