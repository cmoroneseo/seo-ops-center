import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../../migrations/188_tracked_pages_before_after.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');

test('migration 188 is additive and mirrored in schema.sql', () => {
    assert.match(migration, /add column if not exists tracking_mode text not null default 'launch'/);
    assert.match(migration, /check \(tracking_mode in \('launch', 'optimization'\)\)/);
    assert.match(migration, /add column if not exists event_date date/);
    assert.match(migration, /grant update on public.client_tracked_pages to service_role/);
    assert.equal(/\b(drop|truncate|delete)\b/i.test(migration), false);
    assert.equal(/^\s*update\b/im.test(migration), false);
    assert.match(schema, /add column if not exists tracking_mode text not null default 'launch'/);
    assert.match(schema, /add column if not exists event_date date/);
    assert.match(schema, /grant update on public.client_tracked_pages to service_role/);
});
