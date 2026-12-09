import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('migration 162 isolates AI snapshots and facts with tenant reads and a service-only writer', () => {
    const sql = readFileSync(new URL('../../migrations/162_gsc_ai_search.sql', import.meta.url), 'utf8');
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    assert.ok(schema.includes(sql));
    assert.match(sql, /create table public\.gsc_ai_daily_facts/i);
    assert.match(sql, /unique\s*\(client_id, property, data_date, grain, page\)/i);
    assert.match(sql, /alter table public\.gsc_ai_daily_facts enable row level security/i);
    assert.match(sql, /create policy gsc_ai_daily_facts_read .* for select to authenticated\s+using \(organization_id in \(select public\.get_user_org_ids\(\)\)\)/i);
    assert.match(sql, /create function public\.replace_gsc_ai_day\([\s\S]*?security invoker/i);
    assert.match(sql, /revoke all on function public\.replace_gsc_ai_day\([^)]*\) from public, anon, authenticated/i);
    assert.deepEqual([...sql.matchAll(/grant execute on function public\.replace_gsc_ai_day\([^)]*\) to ([^;]+);/gi)].map(match => match[1]), ['service_role']);
    assert.match(sql, /where snapshot\.fetched_at <= excluded\.fetched_at/i);
    assert.doesNotMatch(sql, /alter table (?:public\.)?gsc_history_(?:days|facts)|create or replace function/i);
    assert.match(sql, /-- Rollback:\s*-- drop function public\.replace_gsc_ai_day[^\n]+\s*-- drop table public\.gsc_ai_daily_facts/i);
});
