import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { rollingSpan } from '@/lib/search-reporting/range';
import { readAgencySummary } from './agency-summary';
import { syncEnabled } from './flags';
import { createAgencySummaryHandler, createLeadsHandler } from './routes';

const org = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const span = { start: '2026-03-08', end: '2026-03-11' };
const dates = new URLSearchParams(span).toString();
const url = 'https://app.test/api/whatconverts/summary?';
const synced = '2026-03-11T01:00:00Z'; // Still March 10 in Los Angeles, after the spring DST change.
const profilesTable = 'client_whatconverts_profiles';
const leadsTable = 'whatconverts_leads';

beforeEach(t => {
    t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected network request'));
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(synced) });
});

function profile(client_id: string, profile_id: number, sync_status = 'ok', endDateIso = synced) {
    return { organization_id: org, client_id, profile_id, sync_status, last_synced_at: synced,
        synced_ranges: [{ startDateIso: '2026-03-08T08:00:00Z', endDateIso }] };
}
const call = { organization_id: org, client_id: 'a', profile_id: 1, channel_bucket: 'organic', lead_type: 'Phone Call',
    is_qualified_call: true, lead_date_pt: span.start, spam: false, duplicate: false };

type Row = Record<string, unknown>;
function fixture(profiles: Row[] = [profile('a', 1)], leads: Row[] = [], missing?: string) {
    const reads: { table: string; columns: string; filters: Record<string, unknown> }[] = [];
    const db = { from(table: string) {
        return { select(columns: string) {
            const filters: Record<string, unknown> = {};
            reads.push({ table, columns, filters });
            let rows = table === profilesTable ? profiles : leads;
            const project = (row: Row) => Object.fromEntries(columns.split(',').map(key => [key, row[key]]));
            const query = {
                eq(key: string, value: unknown) {
                    filters[key] = value;
                    rows = rows.filter(row => row[key] === value);
                    return query;
                },
                in(key: string, values: unknown[]) {
                    filters[key] = values;
                    rows = rows.filter(row => values.includes(row[key]));
                    return query;
                },
                gte(key: string, value: string) {
                    filters['gte.' + key] = value;
                    rows = rows.filter(row => String(row[key]) >= value);
                    return query;
                },
                lte(key: string, value: string) {
                    filters['lte.' + key] = value;
                    rows = rows.filter(row => String(row[key]) <= value);
                    return query;
                },
                or(expr: string) {
                    assert.equal(expr, 'lead_date_pt.lte.2026-03-09,and(client_id.in.(b),lead_date_pt.lte.2026-03-10)');
                    rows = rows.filter(row => row.client_id === 'b' || String(row.lead_date_pt) <= '2026-03-09');
                    return query;
                },
                order(key: string) { filters.order = key; return query; },
                async maybeSingle() { return { data: rows.length ? project(rows[0]) : null, error: null }; },
                async range(from: number, to: number) {
                    return { data: rows.slice(from, to + 1).map(project), error: table === missing ? { code: '42P01' } : null };
                },
            };
            return query;
        } };
    } } as unknown as SupabaseClient;
    const deps = {
        member: async (organizationId: string) => ({ ok: true as const, organizationId, role: 'viewer' }),
        connected: (id: string) => syncEnabled({ WHATCONVERTS_ORG_ID: org, WHATCONVERTS_SYNC_ENABLED: 'true' } as NodeJS.ProcessEnv, id),
        db: () => db,
    };
    const handler = createAgencySummaryHandler(deps);
    const get = (params = dates, id = org) => handler(new Request(url + 'organizationId=' + id + '&' + params));
    const single = createLeadsHandler({
        ...deps, member: async clientId => ({ ...await deps.member(org), clientId }),
        manager: async () => assert.fail('No manager check for summary'),
    });
    async function overview(id: string) {
        const response = await single(new Request('https://app.test/leads?summary=1&' + dates), { params: Promise.resolve({ id }) });
        assert.equal(response.status, 200);
        return (await response.json()).summary;
    }
    return { get, deps, reads, db, overview };
}

test('member auth precedes storage, disconnected organizations do not read mappings or leads', async () => {
    const { deps, get, reads } = fixture();
    for (const status of [401, 403]) {
        const handler = createAgencySummaryHandler({ ...deps, member: async id => {
            assert.equal(id, org);
            return { ok: false, status, error: 'Denied' };
        } });
        assert.equal((await handler(new Request(url + 'organizationId=' + org))).status, status);
    }
    assert.deepEqual(await (await get(dates, other)).json(), { ...span, connected: false, clients: {} });
    assert.deepEqual(reads, []);
});

test('UTC rolling ranges default to 28 days and reject invalid or ambiguous inputs', async () => {
    const { get, reads } = fixture([]);
    for (const id of ['', 'not-a-uuid']) assert.equal((await get('', id)).status, 400);
    for (const q of ['days=0', 'days=', 'days=14', 'days=07', 'days=7&' + dates, 'start=2026-03-01', 'end=2026-03-01',
        'start=2026-02-30&end=2026-03-01', 'start=2026-03-08&end=2026-03-07', 'start=2026-03-08&end=2026-03-12',
        'start=2026-03-08T00:00:00Z&end=2026-03-09', 'start=2024-01-01&end=2026-03-11']) {
        assert.equal((await get(q)).status, 400, q);
    }
    assert.deepEqual(reads, []);
    for (const days of [undefined, 7, 28, 90]) {
        const response = await get(days ? 'days=' + days : '');
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        assert.deepEqual(await response.json(), { ...rollingSpan(span.end, days ?? 28), connected: true, clients: {} });
    }
});

test('agency totals match summary=1 across the UTC/PT boundary, with scoped and minimal projections', async () => {
    const { get, reads, overview } = fixture([profile('a', 1), profile('zero', 2),
        { ...profile('foreign', 3), organization_id: other }], [
        call, { ...call, channel_bucket: 'gbp', lead_date_pt: '2026-03-09' },
        { ...call, lead_type: 'Web Form' }, { ...call, lead_type: 'Text Message', channel_bucket: 'gbp' },
        { ...call, channel_bucket: 'ai', is_qualified_call: false },
        { ...call, is_qualified_call: false }, { ...call, lead_date_pt: '2026-03-10' }, { ...call, lead_date_pt: span.end },
        { ...call, lead_date_pt: '2026-03-07' }, { ...call, spam: true }, { ...call, duplicate: true },
        { ...call, organization_id: other }, { ...call, channel_bucket: 'paid' }, { ...call, channel_bucket: 'direct' },
        { ...call, channel_bucket: 'referral' }, { ...call, channel_bucket: 'other' }, { ...call, profile_id: 2 },
        { ...call, client_id: 'unmapped' }, { ...call, client_id: 'zero' },
    ]);
    const result = await (await get()).json();
    const covered = { syncStatus: 'ok', isWindowCovered: true, lastSyncedAt: synced };
    assert.deepEqual(result, { ...span, connected: true, clients: {
        a: { ...covered, totalLeads: 6, organicLeads: 3, gbpLeads: 2, aiLeads: 1, qualifiedCalls: 2 },
        zero: { ...covered, totalLeads: 0, organicLeads: 0, gbpLeads: 0, aiLeads: 0, qualifiedCalls: 0 },
    } });
    assert.deepEqual(reads, [
        { table: profilesTable, columns: 'client_id,profile_id,sync_status,last_synced_at,synced_ranges',
            filters: { organization_id: org, order: 'client_id' } },
        { table: leadsTable, columns: 'client_id,profile_id,channel_bucket,lead_type,is_qualified_call',
            filters: { organization_id: org, channel_bucket: ['organic', 'gbp', 'ai'], spam: false, duplicate: false,
                'gte.lead_date_pt': span.start, 'lte.lead_date_pt': '2026-03-09', order: 'lead_id' } },
    ]);
    for (const id of ['a', 'zero']) {
        const client = result.clients[id];
        assert.deepEqual(await overview(id), {
            organic: client.organicLeads, gbp: client.gbpLeads, ai: client.aiLeads, total: client.totalLeads,
        });
    }
});

test('mixed Pacific cutoffs stay per client in one lead query', async () => {
    const { db, reads, overview } = fixture([profile('a', 1), profile('b', 2, 'ok', '2026-03-11T07:00:00Z')], [
        { ...call, lead_date_pt: '2026-03-10' }, { ...call, client_id: 'b', profile_id: 2, lead_date_pt: '2026-03-10' },
    ]);
    const clients = await readAgencySummary(db, org, span, '2026-03-10');
    assert.equal(reads.length, 2);
    assert.equal(clients.a.totalLeads, 0);
    assert.equal(clients.b.totalLeads, 1);
    for (const id of ['a', 'b']) assert.equal(clients[id].totalLeads, (await overview(id)).total);
});

test('stale coverage on failed profiles and incomplete historical ranges never produce zeros', async () => {
    const profiles = ['error', 'invalid_profile_410', 'never_synced'].map((status, i) => profile(status, i, status));
    profiles.push(profile('gap', 4, 'ok', '2026-03-09T07:00:00Z'));
    const { get, reads, overview } = fixture(profiles, [call]);
    const { clients } = await (await get()).json();
    assert.equal(reads.length, 1);
    for (const row of profiles) {
        assert.deepEqual(clients[row.client_id], { isWindowCovered: false, syncStatus: row.sync_status,
            totalLeads: null, organicLeads: null, gbpLeads: null, aiLeads: null, qualifiedCalls: null, lastSyncedAt: synced });
        assert.equal(await overview(row.client_id), null);
    }
});

test('lead pagination and missing migration handling apply to the whole response', async () => {
    const { get, reads } = fixture(undefined, Array(1001).fill(call));
    assert.equal((await (await get()).json()).clients.a.totalLeads, 1001);
    assert.equal(reads.filter(q => q.table === leadsTable).length, 2);
    for (const table of [profilesTable, leadsTable]) {
        assert.equal((await fixture(undefined, [], table).get()).status, 503);
    }
});
