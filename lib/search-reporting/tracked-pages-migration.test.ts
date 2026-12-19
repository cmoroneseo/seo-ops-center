import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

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
