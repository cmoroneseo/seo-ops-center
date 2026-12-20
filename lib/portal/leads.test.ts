import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { loadPortalHome } from './data';
import { loadPortalLeads } from './leads';

const contact = {
    organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', clientId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    clientName: 'Private client', organizationName: 'Private agency',
};
const env = {
    WHATCONVERTS_ORG_ID: contact.organizationId, WHATCONVERTS_SYNC_ENABLED: 'true',
    WHATCONVERTS_API_TOKEN: 'token', WHATCONVERTS_API_SECRET: 'secret',
};
const now = new Date('2026-03-11T06:30:00Z'); // Still March 10 in Pacific time, after the spring transition.
const mapping = {
    organization_id: contact.organizationId, client_id: contact.clientId, profile_id: 42, account_id: 97,
    sync_status: 'ok', last_error: 'Private error', last_synced_at: now.toISOString(),
    synced_ranges: [{ startDateIso: '2026-01-13T08:00:00Z', endDateIso: now.toISOString() }],
};
const call = {
    channel_bucket: 'organic', lead_type: 'Phone Call', date_created: '2026-02-10T08:00:00+00:00',
    answer_status: 'Answered', is_qualified_call: true, lead_id: 991, phone_name: 'Private line',
    email: 'private@example.test', landing_url: 'https://private.test', transcript: 'Private text',
};

function fixture(options: {
    profile?: typeof mapping | null; rows?: unknown[]; fail?: 'profile' | 'leads' | 'network' | 'secondPage';
} = {}) {
    const requests: URL[] = [];
    const db = createClient('https://db.example.test', 'test-key', { global: {
        fetch: async input => {
            const url = new URL(String(input));
            requests.push(url);
            const profile = url.pathname.endsWith('/client_whatconverts_profiles');
            if (options.fail === 'network') throw new Error('offline');
            const offset = Number(url.searchParams.get('offset'));
            if (options.fail === (profile ? 'profile' : 'leads') || (options.fail === 'secondPage' && offset > 0)) {
                return Response.json({ code: profile ? '42501' : '42P01', message: 'Private error' }, { status: 400 });
            }
            const data = options.profile === undefined ? mapping : options.profile;
            return Response.json(profile ? (data ? [data] : []) : options.rows?.slice(offset, offset + 1000) ?? []);
        },
    } });
    return { requests, load: (config = env) => loadPortalLeads(contact, db, config, now) };
}

test('only scoped SEO rows and the five public metric inputs are read, only aggregates reach the portal', async () => {
    const { requests, load } = fixture({ rows: [
        call, { ...call, lead_type: 'Web Form', date_created: '2026-03-10T06:59:59Z' },
        { ...call, channel_bucket: 'gbp', lead_type: 'Text Message' },
        { ...call, channel_bucket: 'gbp', answer_status: 'Missed', is_qualified_call: false, date_created: '2026-02-10T07:59:59Z' },
        { ...call, channel_bucket: 'ai', lead_type: 'Web Form' },
        { ...call, channel_bucket: 'paid' }, { ...call, channel_bucket: 'direct' },
        { ...call, date_created: '2026-03-10T07:00:00Z' },
    ] });
    const summary = await load();
    assert.deepEqual(requests.map(r => r.pathname), ['/rest/v1/client_whatconverts_profiles', '/rest/v1/whatconverts_leads']);
    for (const { searchParams: query } of requests) {
        assert.equal(query.get('organization_id'), 'eq.' + contact.organizationId);
        assert.equal(query.get('client_id'), 'eq.' + contact.clientId);
    }
    assert.equal(requests[0].searchParams.get('select'), 'organization_id,client_id,profile_id,sync_status,synced_ranges');
    const query = requests[1].searchParams;
    assert.equal(query.get('select'), 'channel_bucket,lead_type,date_created,answer_status,is_qualified_call');
    assert.equal(query.get('profile_id'), 'eq.42');
    assert.equal(query.get('channel_bucket'), 'in.(organic,gbp,ai)');
    assert.equal(query.get('spam'), 'eq.false');
    assert.equal(query.get('duplicate'), 'eq.false');
    assert.deepEqual(query.getAll('lead_date_pt'), ['gte.2026-01-13', 'lte.2026-03-09']);
    assert.ok(summary);
    assert.deepEqual(Object.keys(summary).sort(), ['deltas', 'end', 'kpis', 'start', 'trend']);
    assert.deepEqual([summary.start, summary.end], ['2026-02-10', '2026-03-09']);
    assert.deepEqual(summary.kpis, {
        total: { total: 4, calls: 1, forms: 2, textMessages: 1, qualifiedCalls: 1 },
        organic: { total: 2, calls: 1, forms: 1, textMessages: 0, qualifiedCalls: 1 },
        gbp: { total: 1, calls: 0, forms: 0, textMessages: 1, qualifiedCalls: 0 },
        ai: { total: 1, calls: 0, forms: 1, textMessages: 0, qualifiedCalls: 0 },
        answerRate: 1, qualifiedRate: 1,
    });
    assert.deepEqual(summary.deltas, { total: 3, organic: 2, gbp: 0, ai: 1, answerRate: 1, qualifiedRate: 1 });
    assert.equal(summary.trend.length, 28);
    assert.deepEqual(summary.trend[0], { date: '2026-02-10', organic: 1, gbp: 1, ai: 1 });
    assert.deepEqual(summary.trend[1], { date: '2026-02-11', organic: 0, gbp: 0, ai: 0 });
    assert.deepEqual(summary.trend.at(-1), { date: '2026-03-09', organic: 1, gbp: 0, ai: 0 });
    assert.doesNotMatch(JSON.stringify(summary), /private|sync|profile|account|error|canManage|lead_id|email|transcript|landing|phone|date_created|answer_status/i);
});

test('every page is scoped and counted, and a failed page suppresses partial totals', async () => {
    const rows = [...Array(1000).fill(call), { ...call, channel_bucket: 'gbp' }];
    const { load, requests } = fixture({ rows });
    const summary = await load();
    assert.equal(summary?.kpis.total.total, 1001);
    assert.equal(summary?.trend[0].gbp, 1);
    assert.deepEqual(requests.slice(1).map(url => url.searchParams.get('offset')), ['0', '1000']);
    for (const url of requests.slice(1)) {
        assert.equal(url.searchParams.get('order'), 'lead_id.asc');
        assert.equal(url.searchParams.get('client_id'), 'eq.' + contact.clientId);
        assert.equal(url.searchParams.get('select'), 'channel_bucket,lead_type,date_created,answer_status,is_qualified_call');
    }
    assert.equal(await fixture({ rows, fail: 'secondPage' }).load(), null);
});

test('a covered zero is measured but no prior values are fetched or fabricated without full prior coverage', async () => {
    const { requests, load } = fixture({ profile: { ...mapping,
        synced_ranges: [{ startDateIso: '2026-02-10T08:00:00Z', endDateIso: '2026-03-10T07:00:00Z' }],
    } });
    const summary = await load();
    assert.ok(summary);
    assert.equal(summary.kpis.total.total, 0);
    assert.equal(summary.kpis.answerRate, null);
    assert.equal(summary.kpis.qualifiedRate, null);
    assert.ok(Object.values(summary.deltas).every(value => value === null));
    assert.deepEqual(requests[1].searchParams.getAll('lead_date_pt'), ['gte.2026-02-10', 'lte.2026-03-09']);
});

test('disabled, unconfigured or different organization never accesses the database', async () => {
    for (const patch of [
        { WHATCONVERTS_SYNC_ENABLED: 'TRUE' }, { WHATCONVERTS_SYNC_ENABLED: 'false' }, { WHATCONVERTS_ORG_ID: '' },
        { WHATCONVERTS_ORG_ID: contact.clientId }, { WHATCONVERTS_API_TOKEN: ' ' }, { WHATCONVERTS_API_SECRET: '' },
    ]) {
        const { requests, load } = fixture();
        assert.equal(await load({ ...env, ...patch }), null);
        assert.equal(requests.length, 0);
    }
});

test('unmapped, mismatched, unhealthy or partially covered profiles do not trigger lead reads', async () => {
    for (const profile of [
        null, { ...mapping, organization_id: 'other' }, { ...mapping, client_id: 'other' }, { ...mapping, profile_id: 0 },
        ...['never_synced', 'invalid_profile_410', 'disconnected', 'error', 'unknown'].map(sync_status => ({ ...mapping, sync_status })),
        { ...mapping, synced_ranges: [{ startDateIso: '2026-02-10T08:00:01Z', endDateIso: now.toISOString() }] },
    ]) {
        const { requests, load } = fixture({ profile });
        assert.equal(await load(), null);
        assert.equal(requests.length, 1);
    }
});

test('profile errors, missing lead storage and network failures omit the summary', async () => {
    for (const fail of ['profile', 'leads', 'network'] as const) {
        const { requests, load } = fixture({ fail });
        assert.equal(await load(), null);
        assert.ok(requests.length >= (fail === 'leads' ? 2 : 1));
    }
});

test('portal home includes covered leads without search data and still loads if the lead query fails', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
    const original = process.env;
    process.env = { ...original, ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'test-key' };
    t.after(() => { process.env = original; });
    let failed = false;
    t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
        const path = new URL(input).pathname;
        if (path.endsWith('/client_whatconverts_profiles')) return Response.json([mapping]);
        if (path.endsWith('/whatconverts_leads')) return failed
            ? Response.json({ message: 'Private error' }, { status: 400 }) : Response.json([call]);
        if (path.endsWith('/clients')) return Response.json([{ account_manager_name: 'Team' }]);
        return Response.json([]);
    });
    const home = await loadPortalHome(contact);
    assert.deepEqual(home.performance, []);
    assert.equal(home.leads?.kpis.organic.total, 1);
    assert.doesNotMatch(JSON.stringify(home.leads), /private|profile|email|transcript/i);
    failed = true;
    const fallback = await loadPortalHome(contact);
    assert.equal(fallback.leads, null);
    assert.equal(fallback.managerName, 'Team');
});
