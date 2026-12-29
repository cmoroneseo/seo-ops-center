import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const org = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actor = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const base = { version: 1, hoursMode: 'committed', onboardingBudget: 'separate', contentPieces: 0 };
const monthly = { ...base, mode: 'monthly', contentPieces: 2 };
const lines = [
    { id: 'a', type: 'articles', cadence: 'monthly', quantity: 2 },
    { id: 'b', type: 'gbp_upkeep', cadence: 'monthly', quantity: 1 },
    { id: 'c', type: 'reviews', label: 'Review-request setup', cadence: 'one_time', quantity: 1 },
    { id: 'd', type: 'technical_checks', cadence: 'quarterly', quantity: 3 },
];
const scope = { ...base, mode: 'deliverables', tier: 'foundation', deliverables: lines };

test('192 replays over the existing setup trigger and keeps commitments in sync', async t => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    t.after(() => db.close());
    const sql = readFileSync(new URL('../../migrations/192_deliverables_plan_mode.sql', import.meta.url), 'utf8');
    assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').includes(sql.trim()));
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth;
        create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
        create table organization_members (organization_id uuid, user_id uuid, role text);
        insert into organization_members values ('${org}', '${actor}', 'member');
        create table users (id uuid, full_name text);
        create table clients (
            id uuid primary key, organization_id uuid, name text, domain text,
            account_manager_id uuid, account_manager_name text, onboarding_date date, launch_date date,
            seo_hours numeric, engagement_model text, status text, tier integer, blogs_due_per_month integer,
            setup_scope jsonb constraint clients_setup_scope_check check (setup_scope->>'mode' in ('monthly','custom')),
            campaign_end date, campaign_total_hours numeric
        );
        create function activate_client_setup_scope() returns trigger language plpgsql as $$ begin return new; end $$;
        create trigger clients_activate_setup after update of status, launch_date, setup_scope on clients
            for each row execute function activate_client_setup_scope();
        create table deliverable_commitments (
            id serial primary key, organization_id uuid, client_id uuid references clients(id),
            type text not null check (type in ('Content','Backlink','GBP','Other')), subtype text, title text,
            quantity_per_month numeric(5,1) not null default 1, total_quantity integer,
            cadence text not null check (cadence in ('monthly','quarterly','one_time')),
            engagement_model text not null check (engagement_model in ('Retainer','Campaign')),
            starts_on date not null, is_active boolean not null default true,
            counts_toward_hours boolean default true, custom_fields jsonb not null default '{}'
        );
        create table marketing_plans (id uuid default gen_random_uuid(), organization_id uuid, client_id uuid, title text, steps jsonb);
        create table marketing_plan_items (marketing_plan_id uuid, organization_id uuid, client_id uuid,
            step_key text, title text, description text, priority text, sort_order integer, is_custom boolean,
            roadmap_included boolean, roadmap_phase text, template_key text, source text);
    `);
    await db.exec(sql);
    const create = async (setup: object, hours = 0, id: string = randomUUID()) => {
        await db.query(`select create_client_with_setup($1,$2,'Test',null,null,'2025-01-01',null,$3,$4,
            '[{"key":"start"}]', '[{"title":"First","stepKey":"start","templateKey":"seo.first"}]')`,
        [id, org, hours, JSON.stringify(setup)]);
        return id;
    };
    const launch = (id: string) => db.query("update clients set status='active', launch_date='2025-02-01' where id=$1", [id]);
    const edit = (id: string, setup: object) => db.query('update clients set setup_scope=$2 where id=$1', [id, JSON.stringify(setup)]);
    const rows = async (id: string) => (await db.query(`
        select id, type, subtype, title, quantity_per_month::int, total_quantity, cadence,
            engagement_model, starts_on::text, is_active, counts_toward_hours, custom_fields
        from deliverable_commitments where client_id=$1 order by id`, [id])).rows;
    const client = async (id: string) => (await db.query(`
        select status, engagement_model, seo_hours::int, blogs_due_per_month, campaign_total_hours::int
        from clients where id=$1`, [id])).rows[0];

    const legacy = await create(monthly);
    const custom = await create({ ...base, mode: 'custom' }, 12);
    const plan = await create(scope);
    await db.exec(sql);

    await t.test('execute permissions and invoker security survive replay', async () => {
        const result = await db.query(`
            select proname from pg_proc where proname in
                ('activate_client_setup_scope','create_client_with_setup','validate_deliverables_plan_lines')
                and not prosecdef and not has_function_privilege('anon', oid, 'execute')
                and has_function_privilege('authenticated', oid, 'execute')
                and has_function_privilege('service_role', oid, 'execute')
                and 'search_path=pg_catalog, public' = any(proconfig)`);
        assert.equal(result.rows.length, 3);
    });

    await t.test('monthly content and custom campaign behavior is preserved', async () => {
        assert.equal((await rows(legacy))[0].is_active, false);
        await launch(legacy);
        await edit(legacy, { ...monthly, contentPieces: 5 });
        assert.deepEqual(await rows(legacy), [{
            id: 1, type: 'Content', subtype: null, title: 'Content pieces', quantity_per_month: 5,
            total_quantity: null, cadence: 'monthly', engagement_model: 'Retainer', starts_on: '2025-02-01',
            is_active: true, counts_toward_hours: false,
            custom_fields: { setupManaged: true, fulfillment: 'delivered', mixedContent: true },
        }]);
        await launch(custom);
        assert.deepEqual(await client(custom), { status: 'active', engagement_model: 'Campaign',
            seo_hours: 12, blogs_due_per_month: 0, campaign_total_hours: 12 });
        assert.deepEqual(await rows(custom), []);
        await assert.rejects(create({ ...monthly, contentPieces: 0 }), /at least one service/);
    });

    await t.test('all cadences start inactive, retries are idempotent and launch activates in place', async () => {
        await create(scope, 0, plan);
        assert.deepEqual(await client(plan), { status: 'onboarding', engagement_model: 'Retainer',
            seo_hours: 0, blogs_due_per_month: 0, campaign_total_hours: null });
        const initial = await rows(plan);
        assert.deepEqual(initial, lines.map((line, index) => ({
            id: initial[index].id, type: ['Content', 'GBP', 'Other', 'Other'][index], subtype: line.type,
            title: ['Articles', 'GBP upkeep', 'Review-request setup', 'Technical checks'][index],
            quantity_per_month: line.cadence === 'monthly' ? line.quantity : 0,
            total_quantity: line.cadence === 'monthly' ? null : line.quantity,
            cadence: line.cadence, engagement_model: 'Retainer', starts_on: '2025-01-01',
            is_active: false, counts_toward_hours: false,
            custom_fields: { setupManaged: true, deliverablesPlan: true, lineId: line.id,
                deliverableType: line.type, quantity: line.quantity },
        })));
        await assert.rejects(db.query("update clients set status='active' where id=$1", [plan]), /launched date/);
        await launch(plan);
        assert.deepEqual(await rows(plan), initial.map(row => ({ ...row, starts_on: '2025-02-01', is_active: true })));
    });

    await t.test('edits, removal, reordering and restoration reuse the original row IDs', async () => {
        const before = await rows(plan);
        const changed = { ...lines[0], type: 'page_improvements', quantity: 9, cadence: 'quarterly' };
        const next = { ...scope, deliverables: [lines[3], changed, lines[2]] };
        await edit(plan, next);
        await edit(plan, { ...next, tier: 'momentum' });
        assert.deepEqual(await rows(plan), [
            { ...before[0], title: 'Page improvements', subtype: changed.type, quantity_per_month: 0,
                total_quantity: 9, cadence: 'quarterly', custom_fields: { setupManaged: true,
                    deliverablesPlan: true, lineId: 'a', deliverableType: changed.type, quantity: 9 } },
            { ...before[1], is_active: false }, ...before.slice(2),
        ]);
        await edit(plan, scope);
        assert.deepEqual(await rows(plan), before);
    });

    await t.test('switching preserves the old content row and never activates it again on launch', async () => {
        const id = await create(monthly);
        const [old] = await rows(id);
        await edit(id, scope);
        assert.ok((await rows(id)).every(row => !row.is_active));
        await launch(id);
        await edit(id, { ...scope, tier: 'custom' });
        const [content, ...created] = await rows(id);
        assert.deepEqual(content, old);
        assert.equal(created.length, lines.length);
        assert.ok(created.every(row => row.is_active));
        await edit(legacy, scope);
        assert.equal((await rows(legacy))[0].is_active, false);
    });

    await t.test('monthly creates its own Content row and returning to Deliverables reuses every line', async () => {
        const id = await create(scope);
        await launch(id);
        const active = await rows(id);
        const inactive = active.map(row => ({ ...row, is_active: false }));

        await edit(id, { ...monthly, contentPieces: 5 });
        const switched = await rows(id);
        assert.deepEqual(switched.slice(0, lines.length), inactive);
        assert.equal(switched.length, lines.length + 1);
        const content = switched[lines.length];
        assert.deepEqual(content, {
            id: content.id, type: 'Content', subtype: null, title: 'Content pieces', quantity_per_month: 5,
            total_quantity: null, cadence: 'monthly', engagement_model: 'Retainer', starts_on: '2025-02-01',
            is_active: true, counts_toward_hours: false,
            custom_fields: { setupManaged: true, fulfillment: 'delivered', mixedContent: true },
        });

        await edit(id, scope);
        assert.deepEqual(await rows(id), [...active, { ...content, is_active: false }]);
        await edit(id, monthly);
        assert.deepEqual(await rows(id), [...inactive, { ...content, quantity_per_month: 2 }]);
    });

    await t.test('custom deactivates plan lines without changing their terms or inserting Content', async () => {
        const id = await create(scope);
        await launch(id);
        const active = await rows(id);
        await edit(id, { ...base, mode: 'custom' });
        assert.deepEqual(await rows(id), active.map(row => ({ ...row, is_active: false })));
    });

    await t.test('clearing the setup scope also deactivates plan lines', async () => {
        const id = await create(scope);
        await launch(id);
        const active = await rows(id);
        await db.query('update clients set setup_scope=null where id=$1', [id]);
        assert.deepEqual(await rows(id), active.map(row => ({ ...row, is_active: false })));
    });

    await t.test('without plan lines, custom to monthly inserts Content once and reuses it', async () => {
        const id = await create({ ...base, mode: 'custom' });
        await launch(id);
        await edit(id, monthly);
        const [content] = await rows(id);
        assert.equal(content.is_active, true);
        assert.equal(content.quantity_per_month, 2);
        await edit(id, { ...base, mode: 'custom' });
        assert.deepEqual(await rows(id), [{ ...content, is_active: false, quantity_per_month: 0 }]);
        await edit(id, monthly);
        assert.deepEqual(await rows(id), [content]);
    });

    await t.test('a legacy client without a setup scope cannot switch even with a start date', async () => {
        const id = randomUUID();
        await db.query(`insert into clients (id, organization_id, status, onboarding_date, seo_hours)
            values ($1, $2, 'onboarding', '2025-01-01', null)`, [id, org]);
        await assert.rejects(db.query('update clients set seo_hours=0, setup_scope=$2 where id=$1',
            [id, JSON.stringify(scope)]), /setup scope/i);
        assert.deepEqual(await rows(id), []);
    });

    await t.test('creating or editing plan lines requires a launch or onboarding date', async () => {
        for (const setup of [{ ...base, mode: 'custom' }, scope]) {
            const id = await create(setup);
            const before = await rows(id);
            await assert.rejects(db.query('update clients set onboarding_date=null, setup_scope=$2 where id=$1',
                [id, JSON.stringify({ ...scope, tier: 'custom' })]), /launch date or onboarding date/i);
            assert.deepEqual(await rows(id), before);
        }
    });

    await t.test('contracted hours block a switch even if zeroed in the same statement', async () => {
        const id = await create(monthly, 10);
        await assert.rejects(edit(id, scope));
        await assert.rejects(db.query('update clients set seo_hours=0, setup_scope=$2 where id=$1', [id, JSON.stringify(scope)]), /hours/);
        await assert.rejects(create(scope, 1), /hours/);
        await assert.rejects(db.query('update clients set seo_hours=1 where id=$1', [plan]));
    });

    await t.test('invalid lines and invalid scope fields fail on creation and direct edits', async () => {
        const before = await rows(plan);
        const invalid = [
            ...[null, {}, [], [null], [lines[0], lines[0]], Array.from({ length: 51 }, (_, i) => ({ ...lines[0], id: String(i) })),
                ...[{ id: '' }, { id: ' a' }, { id: 1 }, { id: 'a'.repeat(81) }, { type: 'other' },
                    { label: 1 }, { label: 'x'.repeat(121) }, { type: 'bogus' }, { quantity: '2' },
                    { quantity: 0 }, { quantity: 1000 }, { quantity: 1.5 }, { cadence: 'weekly' }]
                    .map(patch => [{ ...lines[0], ...patch }]),
            ].map(deliverables => ({ ...scope, deliverables })),
            { ...scope, tier: 'invalid' }, { ...scope, contentPieces: 1 },
        ];
        for (const setup of invalid) {
            await assert.rejects(create(setup));
            await assert.rejects(edit(plan, setup));
        }
        assert.deepEqual(await rows(plan), before);
    });
});
