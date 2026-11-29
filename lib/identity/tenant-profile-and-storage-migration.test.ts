import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = readFileSync(new URL('../../migrations/150_tenant_profile_and_storage_scoping.sql', import.meta.url), 'utf8');
const orgA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const orgB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const memberA = '11111111-1111-4111-8111-111111111111';
const memberB = '22222222-2222-4222-8222-222222222222';
const sharedMember = '33333333-3333-4333-8333-333333333333';
const independent = '44444444-4444-4444-8444-444444444444';
const buckets = ['client-logos', 'campaign-screenshots', 'approval-content'];

async function seed(db: PGlite) {
    await db.exec(`
        create role anon nologin;
        create role authenticated nologin;
        create role service_role nologin bypassrls;
        create schema auth;
        create function auth.uid() returns uuid language sql stable as $$
            select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
        $$;
        create table public.users(id uuid primary key);
        create table public.organizations(id uuid primary key);
        create table public.organization_members(
            organization_id uuid references public.organizations,
            user_id uuid references public.users,
            role text not null,
            primary key (organization_id, user_id)
        );
        create function public.get_user_org_ids() returns setof uuid language sql security definer as $$
            select organization_id from public.organization_members where user_id = auth.uid()
        $$;
        create function public.get_user_admin_org_ids() returns setof uuid language sql security definer as $$
            select organization_id from public.organization_members where user_id = auth.uid() and role in ('owner', 'admin')
        $$;
        create function public.handle_new_user() returns trigger language plpgsql security definer as $$ begin return new; end; $$;
        create function public.log_client_change() returns trigger language plpgsql security definer as $$ begin return new; end; $$;
        create function public.log_commitment_change() returns trigger language plpgsql security definer as $$ begin return new; end; $$;
        alter table public.users enable row level security;
        alter table public.organization_members enable row level security;
        grant select on public.users, public.organization_members to anon, authenticated, service_role;
        grant usage on schema auth to anon, authenticated, service_role;
        create policy "Users can view all public profiles" on public.users for select to public using (true);
        create policy "Users can view members in their organizations" on public.organization_members for select
            using (organization_id in (select public.get_user_org_ids()));

        create schema storage;
        create function storage.foldername(name text) returns text[] language sql immutable as $$
            select parts[1:cardinality(parts)-1] from string_to_array(name, '/') as parts
        $$;
        create table storage.objects(bucket_id text, name text, primary key (bucket_id, name));
        alter table storage.objects enable row level security;
        grant usage on schema storage to anon, authenticated, service_role;
        grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
        create policy "Authenticated users can upload client logos" on storage.objects for insert
            to authenticated with check (bucket_id = 'client-logos');
        create policy "Authenticated users can update client logos" on storage.objects for update
            to authenticated using (bucket_id = 'client-logos');
        create policy "Authenticated users can delete client logos" on storage.objects for delete
            to authenticated using (bucket_id = 'client-logos');
        create policy "Public can read client logos" on storage.objects for select to public using (bucket_id = 'client-logos');
        create policy "Allow authenticated uploads" on storage.objects for insert
            to authenticated with check (bucket_id = 'campaign-screenshots');
        create policy "Allow authenticated deletes" on storage.objects for delete
            to authenticated using (bucket_id = 'campaign-screenshots');
        create policy "Allow public reads" on storage.objects for select to public using (bucket_id = 'campaign-screenshots');
        create policy "Authenticated can delete approval content" on storage.objects for delete
            to authenticated using (bucket_id = 'approval-content');
        create policy "Public can read approval content" on storage.objects for select to public using (bucket_id = 'approval-content');

        insert into public.organizations values ('${orgA}'), ('${orgB}');
        insert into public.users values ('${memberA}'), ('${memberB}'), ('${sharedMember}'), ('${independent}');
        insert into public.organization_members values
            ('${orgA}', '${memberA}', 'member'), ('${orgA}', '${sharedMember}', 'owner'),
            ('${orgB}', '${memberB}', 'member'), ('${orgB}', '${sharedMember}', 'owner');
    `);
    for (const bucket of buckets) {
        await db.query('insert into storage.objects values ($1, $2), ($1, $3), ($1, $4)', [
            bucket, `${orgA}/existing.png`, `${orgB}/existing.png`, 'legacy.png',
        ]);
    }
    await db.query('insert into storage.objects values ($1, $2)', ['gbp-approval-uploads', `${orgA}/private.png`]);
}

async function signIn(db: PGlite, userId: string) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
}

test('tenant profile and storage scoping migrates the existing policies', async t => {
    const db = new PGlite();
    try {
        await seed(db);
        const policies = () => db.query(`select * from pg_policies
            where (schemaname, tablename) in (('public', 'users'), ('storage', 'objects'))
            order by schemaname, tablename, policyname`);
        const originalPolicies = (await policies()).rows;
        await db.exec(migration);
        await db.exec(migration);

        await t.test('profiles include the viewer and direct teammates only', async () => {
            const visible = async () => (await db.query<{ id: string }>('select id from public.users order by id')).rows.map(row => row.id);
            await signIn(db, memberA);
            assert.deepEqual(await visible(), [memberA, sharedMember]);
            const memberProfiles = await db.query<{ id: string }>(`select u.id
                from public.organization_members m join public.users u on u.id = m.user_id
                where m.organization_id = $1 order by u.id`, [orgA]);
            assert.deepEqual(memberProfiles.rows.map(row => row.id), [memberA, sharedMember]);
            await signIn(db, sharedMember);
            assert.deepEqual(await visible(), [memberA, memberB, sharedMember]);
            await signIn(db, independent);
            assert.deepEqual(await visible(), [independent]);
            await db.exec("reset request.jwt.claim.sub; set role anon");
            assert.deepEqual(await visible(), []);
            await assert.rejects(db.query('select public.get_shared_org_user_ids()'), { code: '42501' });
        });

        await t.test('anon can still read legacy and tenant-prefixed objects in all three public buckets', async () => {
            for (const bucket of buckets) {
                const { rows } = await db.query<{ name: string }>(
                    'select name from storage.objects where bucket_id = $1 order by name', [bucket],
                );
                assert.deepEqual(rows.map(row => row.name), [`${orgA}/existing.png`, `${orgB}/existing.png`, 'legacy.png']);
                await assert.rejects(db.query('insert into storage.objects values ($1, $2)', [bucket, `${orgA}/anon.png`]), { code: '42501' });
            }
            assert.deepEqual((await db.query("select name from storage.objects where bucket_id = 'gbp-approval-uploads'")).rows, []);
        });

        for (const bucket of buckets) {
            await t.test(`${bucket} applies organization scope to writes`, async () => {
                await signIn(db, memberA);
                const insert = (name: string) => db.query('insert into storage.objects values ($1, $2)', [bucket, name]);
                const rename = (from: string, to: string) => db.query('update storage.objects set name = $3 where bucket_id = $1 and name = $2', [bucket, from, to]);
                const remove = (name: string) => db.query('delete from storage.objects where bucket_id = $1 and name = $2', [bucket, name]);
                const own = `${orgA}/existing.png`;
                const other = `${orgB}/existing.png`;

                await assert.rejects(insert(`${orgB}/new.png`), { code: '42501' });
                await assert.rejects(insert(orgA), { code: '42501' });
                assert.equal((await rename(other, `${orgA}/moved.png`)).affectedRows, 0);
                assert.equal((await remove(other)).affectedRows, 0);
                assert.equal((await remove('legacy.png')).affectedRows, 0);

                if (bucket === 'approval-content') {
                    await assert.rejects(insert(`${orgA}/new.png`), { code: '42501' });
                    assert.equal((await rename(own, `${orgA}/updated.png`)).affectedRows, 0);
                    assert.equal((await remove(own)).affectedRows, 1);

                    await db.exec('set role service_role');
                    assert.equal((await insert(`${orgB}/server.png`)).affectedRows, 1);
                    assert.equal((await rename(`${orgB}/server.png`, `${orgB}/server-updated.png`)).affectedRows, 1);
                } else {
                    assert.equal((await insert(`${orgA}/new.png`)).affectedRows, 1);
                    const upsert = await db.query(`insert into storage.objects values ($1, $2)
                        on conflict (bucket_id, name) do update set name = excluded.name`, [bucket, own]);
                    assert.equal(upsert.affectedRows, 1);
                    await assert.rejects(rename(own, `${orgB}/moved.png`), { code: '42501' });
                    assert.equal((await rename(own, `${orgA}/updated.png`)).affectedRows, 1);
                    assert.equal((await remove(`${orgA}/updated.png`)).affectedRows, 1);
                }
            });
        }

        await t.test('all six definer functions use the pinned search path, and rollback restores the original policies', async () => {
            await db.exec('reset role');
            const { rows } = await db.query<{ proconfig: string[]; prosecdef: boolean }>(`
                select proconfig, prosecdef from pg_proc where pronamespace = 'public'::regnamespace
                and proname in ('get_user_org_ids', 'get_user_admin_org_ids', 'handle_new_user',
                    'log_client_change', 'log_commitment_change', 'get_shared_org_user_ids')
            `);
            assert.equal(rows.length, 6);
            for (const row of rows) {
                assert.deepEqual(row.proconfig, ['search_path=pg_catalog, public']);
                assert.equal(row.prosecdef, true);
            }
            const rollback = migration.slice(migration.indexOf('-- Rollback')).split('\n').slice(1)
                .map(line => line.replace(/^-- ?/, '')).join('\n');
            await db.exec(rollback);
            assert.deepEqual((await policies()).rows, originalPolicies);
        });
    } finally {
        await db.close();
    }
});
