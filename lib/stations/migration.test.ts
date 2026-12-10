import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { STATIONS } from './line.ts';

test('migration 165 is mirrored and keeps the ordered stations in sync with TypeScript', () => {
    const sql = readFileSync(new URL('../../migrations/165_client_station_line.sql', import.meta.url), 'utf8');
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    assert.ok(schema.includes(sql));
    const stationList = /array_position\(array\[([^\]]+)\]/i.exec(sql)?.[1] ?? '';
    assert.deepEqual([...stationList.matchAll(/'([^']+)'/g)].map(match => match[1]), STATIONS);
    for (const table of ['client_station_state', 'client_station_transitions']) {
        assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
        assert.match(sql, new RegExp(`on public\\.${table} for select to authenticated\\s+using \\(organization_id in \\(select public\\.get_user_org_ids\\(\\)\\)`, 'i'));
    }
    assert.match(sql, /on public\.client_station_transitions \(client_id, created_at desc\)/i);
    assert.match(sql, /grant execute on function public\.move_client_station[^;]+to service_role;/i);
    assert.match(sql, /where lower\(name\) = 'floor co design usa'\s+on conflict \(client_id\) do nothing/i);
    assert.doesNotMatch(sql, /alter table public\.(clients|organizations)\b|create or replace function/i);
    assert.match(sql, /-- Rollback:\n-- drop function public\.update_client_station_details/);
});
