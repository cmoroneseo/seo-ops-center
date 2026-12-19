import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sql = readFileSync(new URL('../../migrations/190_whatconverts_integration.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');

test('190 is mirrored verbatim and only creates and secures the two new tables', () => {
    assert.ok(schema.includes(sql));
    const statements = sql.replace(/--.*/g, '').split(';').map(s => s.trim()).filter(Boolean);
    for (const statement of statements) {
        assert.match(statement, /^(create (table|index) if not exists |alter table public\.(client_whatconverts_profiles|whatconverts_leads) enable row level security$|revoke all on |grant select, insert, update, delete on )/i);
        assert.doesNotMatch(statement, /\b(drop|truncate|insert into|delete from|update public\.)\b/i);
    }
    assert.equal(statements.filter(s => s.startsWith('create index')).length, 3);
    for (const name of ['client_whatconverts_profiles', 'whatconverts_leads']) {
        assert.ok(sql.includes('create table if not exists public.' + name));
        assert.ok(sql.includes('alter table public.' + name + ' enable row level security'));
        assert.ok(sql.includes('revoke all on public.' + name + ' from public, anon, authenticated'));
        assert.ok(sql.includes('grant select, insert, update, delete on public.' + name + ' to service_role'));
    }
});

test('lead columns are an exact allowlist, with no contact, raw URL, click ID or payload fields', () => {
    const table = sql.split('create table if not exists public.whatconverts_leads (')[1].split('\n);')[0];
    assert.deepEqual(table.trim().split('\n').map(line => line.trim().split(' ')[0]), [
        'lead_id', 'organization_id', 'client_id', 'profile_id', 'date_created', 'lead_date_pt',
        'lead_type', 'lead_status', 'call_duration_seconds', 'answer_status', 'is_qualified_call',
        'landing_host', 'landing_path', 'page_key', 'lead_source', 'lead_medium', 'lead_campaign',
        'channel_bucket', 'tracking_number', 'phone_name', 'has_gclid', 'has_fbclid', 'spam', 'duplicate', 'synced_at',
    ]);
    assert.match(table, /lead_id bigint primary key/);
    assert.doesNotMatch(sql, /^\s*(contact_\w+|caller_\w+|recording|call_transcription|phone_number|email_address|message|ip_address|lead_analysis|additional_fields|landing_url|lead_url|gclid|fbclid)\b/im);
});
