import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';

test('atomic organization setup enforces permissions, rolls back, deduplicates and repairs orphans', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    const bootstrap = readFileSync(new URL('../../migrations/032_close_identity_and_provider_provenance.sql', import.meta.url), 'utf8');
    const migration = readFileSync(new URL('../../migrations/151_atomic_organization_setup.sql', import.meta.url), 'utf8');

    await db.exec(`
        create role anon;
        create role authenticated;
        create schema auth;
        create table auth.users (id uuid primary key);
        create function auth.uid() returns uuid language sql stable as
          $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
        create function public.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
        ${schema.slice(schema.indexOf('create table public.organizations'), schema.indexOf('-- Durable, one-time organization onboarding grants'))}
        alter table public.organizations enable row level security;
        alter table public.organization_members enable row level security;
        ${bootstrap.slice(0, bootstrap.indexOf('CREATE TABLE IF NOT EXISTS public.organization_invites'))}
        ${migration}
    `);
    await db.query('insert into auth.users (id) values ($1), ($2)', [alice, bob]);
    await db.query("insert into public.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')", [alice, bob]);

    const useRole = async (role: 'anon' | 'authenticated', user = '') => {
        await db.exec(`set role ${role}`);
        await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
    };
    const create = async (name: string) => {
        const { rows } = await db.query<{ id: string; slug: string }>(
            'select * from public.create_organization_with_owner($1)', [name],
        );
        assert.equal(rows.length, 1);
        return rows[0];
    };
    const members = async () => (await db.query(
        'select organization_id, user_id, role from public.organization_members order by user_id',
    )).rows;

    await useRole('anon', alice);
    await assert.rejects(create('Blue Horizon'), { code: '42501', message: /permission denied/ });
    await useRole('authenticated');
    await assert.rejects(create('Blue Horizon'), { code: '42501', message: /authentication required/ });

    await db.exec(`
        reset role;
        alter table public.organization_members add constraint reject_owner check (role <> 'owner');
    `);
    await useRole('authenticated', alice);
    await assert.rejects(create('Blue Horizon'), { code: '23514' });
    await db.exec('reset role');
    assert.deepEqual((await db.query('select id from public.organizations')).rows, []);
    assert.deepEqual(await members(), []);
    await db.exec('alter table public.organization_members drop constraint reject_owner');

    await useRole('authenticated', alice);
    const first = await create('  Blue\t Horizon  ');
    assert.equal(first.slug, 'blue-horizon');
    assert.equal((await create('BLUE HORIZON')).id, first.id);
    await useRole('authenticated', bob);
    const second = await create('Blue Horizon');
    assert.equal(second.slug, 'blue-horizon-2');
    assert.notEqual(second.id, first.id);

    await db.exec('reset role');
    assert.deepEqual(await members(), [
        { organization_id: first.id, user_id: alice, role: 'owner' },
        { organization_id: second.id, user_id: bob, role: 'owner' },
    ]);
    assert.deepEqual((await db.query(
        'select name, slug, created_by, is_internal, subscription_status, plan_type from public.organizations order by slug',
    )).rows, [
        { name: 'Blue Horizon', slug: 'blue-horizon', created_by: alice, is_internal: false, subscription_status: 'trialing', plan_type: 'starter' },
        { name: 'Blue Horizon', slug: 'blue-horizon-2', created_by: bob, is_internal: false, subscription_status: 'trialing', plan_type: 'starter' },
    ]);

    const { rows: [orphan] } = await db.query<{ id: string }>(
        "insert into public.organizations (name, slug, created_by) values ('Open  Space', 'legacy-space', $1) returning id", [alice],
    );
    const { rows: [internal] } = await db.query<{ id: string }>(
        "insert into public.organizations (name, slug, created_by, is_internal) values ('Internal', 'internal', $1, true) returning id", [alice],
    );
    await useRole('authenticated', alice);
    const repaired = await create('open space');
    assert.equal(repaired.id, orphan.id);
    assert.equal(repaired.slug, 'legacy-space');
    assert.equal((await create('Open Space')).id, orphan.id);
    const external = await create('Internal');
    assert.equal(external.slug, 'internal-2');

    await db.exec('reset role');
    assert.deepEqual((await db.query(
        'select user_id, role from public.organization_members where organization_id = $1', [orphan.id],
    )).rows, [{ user_id: alice, role: 'owner' }]);
    assert.deepEqual((await db.query(
        'select id from public.organization_members where organization_id = $1', [internal.id],
    )).rows, []);
    assert.deepEqual((await db.query(
        'select is_internal from public.organizations where id = $1', [external.id],
    )).rows, [{ is_internal: false }]);
});
