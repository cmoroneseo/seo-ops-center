import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const sharedMigration = readFileSync(new URL('../../migrations/187_shared_tracked_pages.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../migrations/189_tracked_pages_before_after.sql', import.meta.url), 'utf8');
const launchDateMigration = readFileSync(new URL('../../migrations/188_tracked_pages_launch_date.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');

test('migration 189 is idempotent and mirrored in schema.sql', () => {
    assert.match(launchDateMigration, /add column if not exists launch_date date/);
    assert.match(migration, /add column if not exists tracking_mode text not null default 'launch'/);
    assert.match(migration, /drop constraint if exists client_tracked_pages_tracking_mode_check/);
    assert.match(migration, /check \(tracking_mode in \('launch', 'optimization'\)\)/);
    assert.match(migration, /add column if not exists event_date date/);
    assert.match(migration, /grant update on public.client_tracked_pages to service_role/);
    assert.equal(/\b(truncate|delete)\b/i.test(migration), false);
    assert.equal(/^\s*update\b/im.test(migration), false);
    assert.match(schema, /launch_date date/);
    assert.match(schema, /add column if not exists tracking_mode text not null default 'launch'/);
    assert.match(schema, /drop constraint if exists client_tracked_pages_tracking_mode_check/);
    assert.match(schema, /add column if not exists event_date date/);
    assert.match(schema, /grant update on public.client_tracked_pages to service_role/);
});

test('tracked page type columns stay unconstrained text and service_role can update rows', () => {
    assert.match(sharedMigration, /page_type text not null,/);
    assert.match(sharedMigration, /page_type text,/);
    assert.equal(/check\s*\(\s*page_type/i.test(sharedMigration), false);
    assert.equal(/check\s*\(\s*page_type/i.test(launchDateMigration), false);
    assert.equal(/check\s*\(\s*page_type/i.test(migration), false);
    assert.match(launchDateMigration, /grant update on public.client_tracked_pages to service_role/);
    assert.match(migration, /grant update on public.client_tracked_pages to service_role/);
    const trackedPages = schema.slice(schema.indexOf('create table public.client_tracked_pages'));
    const trackedSection = trackedPages.slice(0, trackedPages.indexOf('grant update on public.client_tracked_pages to service_role;') + 80);
    assert.match(trackedSection, /page_type text not null,/);
    assert.match(trackedSection, /page_type text,/);
    assert.equal(/check\s*\(\s*page_type/i.test(trackedSection), false);
    assert.match(trackedSection, /grant select, insert, update, delete on public.client_tracked_pages to service_role/);
    assert.match(trackedSection, /grant update on public.client_tracked_pages to service_role/);
});
