import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { handleSearchEventsCron } from './cron.ts';
import { parseGoogleStatusIncidents, type GoogleStatusResult } from './google-status.ts';
import { googleWritePlan, SearchEventsUnavailable, type GoogleWritePlan } from './store.ts';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const migration = read('migrations/181_search_events.sql');
const init = read('migrations/001_init_seo_ops_schema.sql');
const incidents = JSON.parse(readFileSync(new URL('./fixtures/incidents.json', import.meta.url), 'utf8')) as Record<string, unknown>[];

const orgA = '11111111-1111-4111-8111-111111111111';
const orgB = '22222222-2222-4222-8222-222222222222';
const userA = '33333333-3333-4333-8333-333333333333';

async function database(t: TestContext) {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        create role authenticated nologin;
        create role anon nologin;
        create role service_role nologin bypassrls;
        create schema auth;
        create function auth.uid() returns uuid language sql stable as $$
            select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
        $$;
        grant usage on schema auth, public to authenticated, anon, service_role;
        create table public.organizations (id uuid primary key);
        create table public.organization_members (organization_id uuid not null, user_id uuid not null, role text not null);
        insert into public.organizations values ('${orgA}'), ('${orgB}');
        insert into public.organization_members values ('${orgA}', '${userA}', 'member');
    `);
    const fn = init.match(/create or replace function get_user_org_ids\(\)[\s\S]*?\$\$ language sql security definer;/i)?.[0];
    assert.ok(fn);
    await db.exec(fn);
    await db.exec(migration);
    return db;
}

/** The same statement PostgREST runs for upsert(onConflict: 'source,external_id'). */
async function applyPlan(db: PGlite, plan: GoogleWritePlan, now: string) {
    for (const batch of plan.upserts) {
        for (const row of batch) {
            const columns = Object.keys(row);
            const updates = columns.filter(column => column !== 'source' && column !== 'external_id');
            await db.query(
                `insert into public.search_events (${columns.join(', ')}) values (${columns.map((_, i) => `$${i + 1}`).join(', ')})
                 on conflict (source, external_id) do update set ${updates.map(column => `${column} = excluded.${column}`).join(', ')}`,
                columns.map(column => row[column]),
            );
        }
    }
    for (const item of plan.finish) {
        await db.query(
            "update public.search_events set status = 'complete', ended_at = $1, updated_at = $2 where source = 'google_status' and external_id = $3 and started_at is not null",
            [item.endedAt, now, item.externalId],
        );
    }
}

function jsonResult(payload: unknown): Extract<GoogleStatusResult, { ok: true }> {
    const rows = parseGoogleStatusIncidents(payload);
    assert.ok(rows);
    return { ok: true, source: 'json', rows };
}

async function googleRows(db: PGlite) {
    return (await db.query<{ id: string; external_id: string; status: string; started_at: Date | null; ended_at: Date | null }>(
        "select id, external_id, status, started_at, ended_at from public.search_events where source = 'google_status' order by external_id",
    )).rows;
}

test('migration 181 is in schema.sql with a shared read policy and service-only writes', () => {
    const schema = read('schema.sql');
    assert.ok(schema.includes(migration));
    assert.match(migration, /create table public\.search_events/i);
    assert.match(migration, /unique \(source, external_id\)/i);
    assert.match(migration, /alter table public\.search_events enable row level security/i);
    assert.match(migration, /create policy search_events_read on public\.search_events for select to authenticated\s+using \(organization_id is null or organization_id in \(select public\.get_user_org_ids\(\)\)\)/i);
    assert.match(migration, /revoke all on public\.search_events from public, anon, authenticated/i);
    assert.match(migration, /grant select on public\.search_events to authenticated;/i);
    assert.doesNotMatch(migration, /grant (insert|update|delete|all)[^;]*to authenticated/i);
    assert.match(migration, /-- Rollback:\s*-- drop table public\.search_events;/i);
});

test('ingesting the same Google read twice keeps one row per incident', async t => {
    const db = await database(t);
    await applyPlan(db, googleWritePlan(jsonResult(incidents), '2026-12-13T23:00:00Z'), '2026-12-13T23:00:00Z');
    const first = await googleRows(db);
    assert.equal(first.length, 12);
    await applyPlan(db, googleWritePlan(jsonResult(incidents), '2026-12-14T11:00:00Z'), '2026-12-14T11:00:00Z');
    assert.deepEqual(await googleRows(db), first);
    const announced = first.filter(row => row.status === 'announced');
    assert.equal(announced.length, 1);
    assert.equal(announced[0].started_at, null);
});

test('a later read moves the December core update to rolling out on the same row', async t => {
    const db = await database(t);
    await applyPlan(db, googleWritePlan(jsonResult(incidents), '2026-12-13T23:00:00Z'), '2026-12-13T23:00:00Z');
    const before = (await googleRows(db)).find(row => row.external_id === 'AXrqxXXdtSjj3672ux7X');
    assert.equal(before?.status, 'announced');

    const released = structuredClone(incidents);
    const december = released.find(item => item.id === 'AXrqxXXdtSjj3672ux7X')!;
    const update = { when: '2026-12-15T17:00:00+00:00', text: 'Released the December 2026 core update.', status: 'SERVICE_INFORMATION' };
    december.updates = [update, ...(december.updates as unknown[])];
    december.most_recent_update = update;
    await applyPlan(db, googleWritePlan(jsonResult(released), '2026-12-15T23:00:00Z'), '2026-12-15T23:00:00Z');

    const after = await googleRows(db);
    assert.equal(after.length, 12);
    const row = after.find(item => item.external_id === 'AXrqxXXdtSjj3672ux7X');
    assert.equal(row?.id, before?.id);
    assert.equal(row?.status, 'rolling_out');
    assert.equal(row?.started_at?.toISOString(), '2026-12-15T17:00:00.000Z');
});

test('the Atom fallback finishes a stored update without touching its start', async t => {
    const db = await database(t);
    await applyPlan(db, googleWritePlan(jsonResult(incidents), '2026-12-13T23:00:00Z'), '2026-12-13T23:00:00Z');
    await db.exec("update public.search_events set status = 'rolling_out', ended_at = null where external_id = 'heo3hA3QQ3rnMjqxFW5z'");
    const startedBefore = (await googleRows(db)).find(row => row.external_id === 'heo3hA3QQ3rnMjqxFW5z')?.started_at;
    assert.ok(startedBefore);
    const atom: GoogleStatusResult = { ok: true, source: 'atom', changes: [
        { change: 'complete', externalId: 'heo3hA3QQ3rnMjqxFW5z', endedAt: '2026-12-09T12:43:26.000Z' },
        { change: 'complete', externalId: 'AXrqxXXdtSjj3672ux7X', endedAt: '2026-12-20T00:00:00.000Z' },
    ] };
    await applyPlan(db, googleWritePlan(atom, '2026-12-14T00:00:00Z'), '2026-12-14T00:00:00Z');
    const rows = await googleRows(db);
    const spam = rows.find(row => row.external_id === 'heo3hA3QQ3rnMjqxFW5z');
    assert.equal(spam?.status, 'complete');
    assert.equal(spam?.ended_at?.toISOString(), '2026-12-09T12:43:26.000Z');
    assert.equal(spam?.started_at?.toISOString(), startedBefore.toISOString());
    // An update that never started is not marked finished by the feed.
    assert.equal(rows.find(row => row.external_id === 'AXrqxXXdtSjj3672ux7X')?.status, 'announced');
});

test('staff read Google events and their own notes; nobody writes from the browser', async t => {
    const db = await database(t);
    await applyPlan(db, googleWritePlan(jsonResult(incidents), '2026-12-13T23:00:00Z'), '2026-12-13T23:00:00Z');
    await db.exec(`
        insert into public.search_events (organization_id, source, kind, title, status, started_at)
        values ('${orgA}', 'manual', 'gsc_data_issue', 'Search Console data delay', 'rolling_out', '2026-11-09T00:00:00Z'),
               ('${orgB}', 'manual', 'rank_tracker_outage', 'Other agency note', 'rolling_out', '2026-11-18T00:00:00Z');
    `);

    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userA]);
    const visible = (await db.query<{ title: string; source: string }>('select title, source from public.search_events')).rows;
    assert.equal(visible.filter(row => row.source === 'google_status').length, 12);
    assert.deepEqual(visible.filter(row => row.source === 'manual').map(row => row.title), ['Search Console data delay']);
    await assert.rejects(db.exec(`insert into public.search_events (organization_id, source, kind, title, status) values ('${orgA}', 'manual', 'other', 'x', 'complete')`), /permission denied/);
    await assert.rejects(db.exec("update public.search_events set title = 'x'"), /permission denied/);
    await assert.rejects(db.exec('delete from public.search_events'), /permission denied/);

    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    assert.equal((await db.query('select 1 from public.search_events where organization_id is not null')).rows.length, 0);

    await db.exec('reset role; set role anon');
    await assert.rejects(db.exec('select 1 from public.search_events'), /permission denied/);
    await db.exec('reset role; set role service_role');
    await db.exec(`insert into public.search_events (organization_id, source, kind, title, status, started_at) values ('${orgB}', 'manual', 'ai_model_change', 'Model switch', 'complete', '2026-11-01T00:00:00Z')`);
});

test('rows that would mislead are rejected', async t => {
    const db = await database(t);
    await assert.rejects(db.exec("insert into public.search_events (source, kind, title, status) values ('manual', 'other', 'No agency', 'complete')"), /check/);
    await assert.rejects(db.exec(`insert into public.search_events (organization_id, source, external_id, kind, title, status) values ('${orgA}', 'google_status', 'x', 'core_update', 'Agency Google row', 'complete')`), /check/);
    await assert.rejects(db.exec("insert into public.search_events (source, external_id, kind, title, status, started_at) values ('google_status', 'y', 'core_update', 'Started but announced', 'announced', now())"), /check/);
    await assert.rejects(db.exec("insert into public.search_events (source, external_id, kind, title, status, started_at, ended_at) values ('google_status', 'z', 'core_update', 'Ends first', 'complete', '2026-11-10', '2026-11-01')"), /check/);
});

test('the cron does nothing with the flag off and writes nothing when Google cannot be read', async () => {
    let reads = 0;
    let writes = 0;
    const deps = {
        enabled: () => false,
        read: async (): Promise<GoogleStatusResult> => { reads += 1; return jsonResult(incidents); },
        write: async (plan: GoogleWritePlan) => { writes += 1; return plan.upserts.flat().length; },
        now: () => new Date('2026-12-14T03:00:00Z'),
    };
    assert.deepEqual(await handleSearchEventsCron(deps), { enabled: false });
    assert.equal(reads, 0);

    assert.deepEqual(await handleSearchEventsCron({ ...deps, enabled: () => true }), { enabled: true, source: 'json', written: 12 });
    assert.deepEqual(
        await handleSearchEventsCron({ ...deps, enabled: () => true, read: async () => ({ ok: false, error: 'Google Search Status Dashboard could not be read.' }) }),
        { error: 'Google Search Status Dashboard could not be read.' },
    );
    assert.equal(writes, 1);
    assert.deepEqual(
        await handleSearchEventsCron({ ...deps, enabled: () => true, write: async () => { throw new SearchEventsUnavailable(); } }),
        { enabled: true, skipped: 'Apply migration 181 before search events are saved.' },
    );
});
