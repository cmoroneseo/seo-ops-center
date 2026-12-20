import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Profile } from './store';
import { aggregateLeads, leadWindows, type SeoLeadRow } from './leads';
import { createLeadsHandler } from './routes';

const scope = { organizationId: 'org', clientId: 'client' };
const profile: Profile = {
    ...scope, profileId: 42, accountId: 1, hostAliases: [], syncStatus: 'ok', updatedAt: '2026-03-11T00:00:00Z',
    lastSyncedAt: '2026-03-11T00:00:00Z', lastError: null,
    syncedRanges: [{ startDateIso: '2026-03-06T08:00:00Z', endDateIso: '2026-03-11T00:00:00Z' }],
};
const dates = { start: '2026-03-08', end: '2026-03-09' };
const windows = leadWindows(dates, profile, '2026-03-10');
function lead(id: number, patch: Partial<SeoLeadRow> = {}): SeoLeadRow {
    return {
        lead_id: id, lead_type: 'Phone Call', lead_date_pt: '2026-03-08', date_created: '2026-03-08T13:00:00Z',
        landing_host: 'alias.test', landing_path: '/Hello', page_key: 'example.test/hello', channel_bucket: 'organic',
        answer_status: 'Answered', is_qualified_call: true, call_duration_seconds: 62, phone_name: 'Search',
        lead_source: 'google', spam: false, duplicate: false, ...patch,
    };
}

test('only SEO leads count, including texts, AI Search and unattributed organic leads, with GBP kept out of pages', () => {
    const noPage = { page_key: null, landing_path: null, landing_host: null };
    const result = aggregateLeads([
        lead(1), lead(2, { lead_type: 'Text Message' }), lead(3, { ...noPage, lead_type: 'Web Form' }),
        lead(4, { ...noPage, channel_bucket: 'gbp' }), lead(5, { spam: true }), lead(6, { duplicate: true }),
        lead(7, { channel_bucket: 'paid' }), lead(8, { lead_date_pt: '2026-03-07' }),
        lead(9, { channel_bucket: 'gbp', lead_type: 'Text Message' }),
        lead(10, { channel_bucket: 'ai', lead_source: 'chatgpt.com' }),
        lead(11, { channel_bucket: 'direct' }), lead(12, { channel_bucket: 'referral' }),
        lead(13, { channel_bucket: 'other' }),
    ], windows, new Set(['example.test/hello']));
    assert.deepEqual(result.kpis?.total, { total: 6, calls: 3, forms: 1, textMessages: 2, qualifiedCalls: 3 });
    assert.equal(result.kpis?.organic.total, 3);
    assert.equal(result.kpis?.gbp.total, 2);
    assert.equal(result.kpis?.ai.total, 1);
    assert.equal(result.deltas.total, 5);
    assert.equal(result.deltas.organic, 2);
    assert.equal(result.deltas.ai, 1);
    assert.equal(result.trend[0].organic.qualifiedCalls, 1);
    assert.equal(result.trend[0].ai.total, 1);
    assert.equal(result.trend[1].gbp.total, 0);
    assert.equal(result.pages.length, 1);
    assert.equal(result.pages[0].tracked, true);
    assert.equal(result.pages[0].canonicalUrl, 'https://alias.test/Hello');
    assert.equal(result.pages[0].totalLeads, 2);
    assert.equal(result.pages[0].aiLeads, 1);
    assert.equal(result.unattributedOrganic?.totalLeads, 1);
    assert.equal(result.recent.length, 6);
    assert.equal(result.recent.find(row => row.channelBucket === 'ai')?.leadSource, 'chatgpt.com');
});

test('PT spring transition, UTC tomorrow trim, same-length prior and genuine gaps', () => {
    const partial = { ...profile, syncedRanges: [{ startDateIso: '2026-03-08T08:00:00Z', endDateIso: '2026-03-10T07:00:00Z' }] };
    const trimmed = leadWindows({ ...dates, end: '2026-03-11' }, partial, '2026-03-10');
    assert.equal(trimmed.omittedIncompleteToday, true);
    assert.equal(trimmed.isWindowCovered, true);
    assert.equal(trimmed.isPriorWindowCovered, false);
    assert.equal(trimmed.priorStart, '2026-03-06');
    assert.equal(trimmed.end, '2026-03-09');
    const data = aggregateLeads([], trimmed, new Set());
    assert.equal(data.kpis?.total.total, 0);
    assert.ok(Object.values(data.deltas).every(d => d === null));
    assert.equal(leadWindows({ ...dates, start: '2026-03-07' }, partial, '2026-03-10').isWindowCovered, false);
    assert.equal(leadWindows({ start: '2026-03-10', end: '2026-03-10' }, partial, '2026-03-10').isWindowCovered, false);
    for (const state of [null, ...(['error', 'never_synced', 'invalid_profile_410'] as const).map(syncStatus => ({ ...profile, syncStatus }))]) {
        const result = aggregateLeads([lead(1)], leadWindows(dates, state, '2026-03-10'), new Set());
        assert.equal(result.kpis, null);
        assert.equal(result.unattributedOrganic, null);
        assert.deepEqual(result.recent, []);
        assert.equal(result.missedCallRate, null);
    }
});

test('missed rate uses known outcomes only, alert requires >25% and at least five SEO calls', () => {
    function calls(total: number, missed: number, unknown = 0) {
        return aggregateLeads(Array.from({ length: total }, (_, i) => lead(i + 1, {
            answer_status: i < missed ? 'Call Canceled' : i >= total - unknown ? null : 'Answered',
            is_qualified_call: i >= missed && i < total - unknown,
        })), windows, new Set());
    }
    assert.equal(calls(8, 2).highMissedCallAlert, false);
    assert.equal(calls(4, 3).highMissedCallAlert, false);
    assert.equal(calls(5, 2).highMissedCallAlert, true);
    assert.equal(calls(5, 2, 1).missedCallRate, 0.5);
    assert.equal(calls(5, 2, 1).kpis?.callRates.qualifiedRate, 0.4);
    assert.equal(calls(5, 0, 5).missedCallRate, null);
    assert.equal(calls(5, 0, 5).highMissedCallAlert, false);
});

test('recent feed is newest first, capped independently of totals and explicitly projected', () => {
    const rows = Array.from({ length: 204 }, (_, i) => ({ ...lead(i), extra: 'private' }));
    rows[0].date_created = '2026-03-08T18:00:00Z';
    const result = aggregateLeads(rows, windows, new Set());
    assert.equal(result.kpis?.total.total, 204);
    assert.equal(result.recent.length, 200);
    assert.equal(result.recent[0].leadId, 0);
    assert.doesNotMatch(JSON.stringify(result), /private/);
});

function fixture(options: { enabled?: boolean; auth?: boolean; missing?: boolean } = {}) {
    const queries: { table: string; columns: string; filters: Record<string, unknown> }[] = [];
    const db = { from(table: string) {
        return { select(columns: string) {
            const filters: Record<string, unknown> = {};
            queries.push({ table, columns, filters });
            const query = {
                eq(key: string, value: unknown) { filters[key] = value; return query; },
                in(key: string, values: unknown) { filters[key] = values; return query; },
                gte() { return query; }, lte() { return query; }, order() { return query; },
                async maybeSingle() { return { data: { organization_id: 'org', client_id: 'client', profile_id: 42,
                    sync_status: 'ok', synced_ranges: profile.syncedRanges, last_synced_at: profile.lastSyncedAt,
                }, error: null }; },
                async range() { return { data: table === 'whatconverts_leads' ? [lead(1)] : [],
                    error: options.missing ? { code: '42P01' } : null }; },
            };
            return query;
        } };
    } } as unknown as SupabaseClient;
    const handler = createLeadsHandler({
        member: async () => options.auth === false ? { ok: false, error: 'Forbidden', status: 403 } : { ok: true, ...scope, role: 'viewer' },
        manager: async () => ({ ok: true, ...scope, clientId: 'other' }),
        connected: () => options.enabled !== false, db: () => db,
    });
    return { queries, get: (q = 'start=2026-03-08&end=2026-03-09') =>
        handler(new Request('https://app.test/leads?' + q), { params: Promise.resolve({ id: 'requested' }) }) };
}

test('member-only reads use the authorized scope, explicit safe columns and fail-closed permissions', async t => {
    t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected request'));
    const { queries, get } = fixture();
    const response = await get();
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.canManageIntegrations, false);
    assert.equal(data.canTrackPages, false);
    assert.equal(data.kpis.total.total, 1);
    const query = queries.find(q => q.table === 'whatconverts_leads')!;
    assert.deepEqual(query.filters, { organization_id: 'org', client_id: 'client', profile_id: 42,
        channel_bucket: ['organic', 'gbp', 'ai'], spam: false, duplicate: false });
    assert.deepEqual(query.columns.split(',').sort(), ['lead_id', 'date_created', 'lead_date_pt', 'lead_type',
        'landing_host', 'landing_path', 'page_key', 'channel_bucket', 'lead_source', 'answer_status', 'call_duration_seconds',
        'is_qualified_call', 'phone_name', 'spam', 'duplicate'].sort());
    assert.equal(queries.find(q => q.table === 'client_tracked_pages')?.columns, 'page_key');
    assert.equal((await fixture({ missing: true }).get()).status, 503);
    assert.equal((await fixture({ auth: false }).get()).status, 403);
    const disabled = fixture({ enabled: false });
    assert.equal((await (await disabled.get()).json()).kpis, null);
    assert.equal(disabled.queries.length, 0);
});

test('missing, impossible, inverted and future dates return 400 before storage', async () => {
    const { get, queries } = fixture();
    for (const query of ['', 'start=2026-02-30&end=2026-03-01', 'start=2026-02-03&end=2026-02-01',
        'start=2026-03-01&end=9999-12-31', 'start=2026-03-01T00:00:00Z&end=2026-03-02']) {
        assert.equal((await get(query)).status, 400);
    }
    assert.deepEqual(queries, []);
});

test('malformed attribution cannot expose a query string, contact label or IP in the report', () => {
    const rows = [
        lead(1, { landing_path: '/page?private', page_key: 'example.test/page?private' }),
        lead(2, { landing_path: '/192.0.2.1', page_key: 'example.test/192.0.2.1' }),
        lead(3, { phone_name: 'private@example.test', answer_status: 'unknown' }),
        lead(4, { channel_bucket: 'ai', lead_source: 'chatgpt.com?private' }),
    ];
    const result = aggregateLeads(rows, windows, new Set());
    assert.doesNotMatch(JSON.stringify(result), /private|192\.0\.2\.1/);
    assert.equal(result.recent.find(row => row.leadId === 4)?.leadSource, null);
    assert.equal(result.kpis?.callRates.unknown, 1);
    assert.equal(result.kpis?.organic.total, 3);
    assert.equal(result.unattributedOrganic?.totalLeads, 2);
});

test('Overview only requests channel attribution and does not load tracked pages', async () => {
    const { queries, get } = fixture();
    const response = await get('start=2026-03-08&end=2026-03-09&summary=1');
    assert.deepEqual(await response.json(), { summary: { organic: 1, gbp: 0, ai: 0, total: 1 } });
    assert.equal(queries.find(q => q.table === 'whatconverts_leads')?.columns, 'channel_bucket');
    assert.ok(!queries.some(q => q.table === 'client_tracked_pages'));
});
