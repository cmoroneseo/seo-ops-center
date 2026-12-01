import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// The app's Stop (timer drawer) finalizes through finalize_time_attempt.
// A bot timer is never finalized there: only the bot stop route closes it.

const actor = '00000000-0000-0000-0000-000000000001';
const org = '00000000-0000-0000-0000-000000000010';
const client = '00000000-0000-0000-0000-000000000011';
const task = '00000000-0000-0000-0000-000000000020';
const bot = '00000000-0000-0000-0000-000000000040';
const log = '345f7727-a565-4e6b-ac52-3eef6eb88d45';

function finalizeFunction(): string {
    const sql = readFileSync(new URL('../../migrations/033_planner_time_segments.sql', import.meta.url), 'utf8');
    const start = sql.indexOf('create or replace function public.finalize_time_attempt(');
    const end = sql.indexOf('$$;', start);
    assert.ok(start >= 0 && end > start);
    return sql.slice(start, end + 3);
}

async function database(): Promise<PGlite> {
    const db = new PGlite();
    await db.exec(`
        create role authenticated;
        create schema auth;
        create function auth.uid() returns uuid language sql as $$
          select nullif(current_setting('test.actor', true), '')::uuid
        $$;
        create table public.organization_members (organization_id uuid, user_id uuid);
        create table public.clients (id uuid primary key, organization_id uuid);
        create table public.projects (id uuid primary key, organization_id uuid, client_id uuid);
        create table public.tasks (id uuid primary key, organization_id uuid, client_id uuid, project_id uuid, title text, status text);
        create table public.time_logs (
            id uuid primary key default gen_random_uuid(),
            organization_id uuid, client_id uuid, project_id uuid, task_id uuid, user_id uuid,
            date date, hours numeric, description text, billable boolean, counts_toward_budget boolean,
            status text, timer_started_at timestamptz, elapsed_seconds integer, category text,
            planned_starts_at timestamptz, planned_minutes integer, planner_event_id uuid,
            reviewing_at timestamptz, operation_id uuid, bot_key_id uuid,
            created_at timestamptz not null default now()
        );
        create table public.time_log_segments (
            id uuid primary key default gen_random_uuid(),
            time_log_id uuid, organization_id uuid, user_id uuid,
            started_at timestamptz not null, ended_at timestamptz
        );
        insert into public.organization_members values ('${org}', '${actor}');
        insert into public.clients values ('${client}', '${org}');
        insert into public.tasks values ('${task}', '${org}', '${client}', null, 'Build What We Buy pages', 'in_progress');
        insert into public.time_logs (id, organization_id, client_id, task_id, user_id, date, hours, description,
            billable, counts_toward_budget, status, timer_started_at, elapsed_seconds, bot_key_id)
        values ('${log}', '${org}', '${client}', '${task}', '${actor}', '2026-11-13', 0, 'Build What We Buy pages',
            true, true, 'paused', null, 9302, '${bot}');
        insert into public.time_log_segments (time_log_id, organization_id, user_id, started_at, ended_at) values
          ('${log}', '${org}', '${actor}', '2026-11-13T17:38:14.652Z', '2026-11-13T19:15:00Z'),
          ('${log}', '${org}', '${actor}', '2026-11-13T21:45:00Z', '2026-11-13T22:43:17.086496Z');
        select set_config('test.actor', '${actor}', false);
    `);
    await db.exec(finalizeFunction());
    return db;
}

test('the app stop cannot finalize a paused bot timer, so it cannot write different hours', async () => {
    const db = await database();
    await assert.rejects(
        db.query(
            'select * from public.finalize_time_attempt($1, $2, true, true, $3, gen_random_uuid(), $4)',
            [log, 'App stop', 'America/Los_Angeles', '2026-12-01T21:00:00Z'],
        ),
        /time attempt is not finalizable/,
    );
    const { rows } = await db.query<{ status: string; hours: string; elapsed_seconds: number }>(
        'select status, hours::text as hours, elapsed_seconds from public.time_logs',
    );
    assert.deepEqual(rows, [{ status: 'paused', hours: '0', elapsed_seconds: 9302 }]);
});

test('the app timer readers skip bot rows, so the drawer never offers Stop on one', () => {
    for (const path of ['../supabase/time-logs.ts', '../../app/api/time-tracking/route.ts']) {
        const source = readFileSync(new URL(path, import.meta.url), 'utf8');
        const openReads = source.match(/\.eq\('status', 'in_progress'\)\s*(?:\/\/[^\n]*\n\s*)?\.is\('bot_key_id', null\)/g) ?? [];
        assert.ok(openReads.length >= 1, path);
    }
});
