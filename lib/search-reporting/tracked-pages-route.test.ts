import assert from 'node:assert/strict';
import test from 'node:test';

import type { SearchQuery } from './load';
import { beforeAfterWindows, eachDate, launchWindow, PAGE_TYPES } from './tracked-pages';
import { whatConvertsWindowTotal } from './tracked-pages-whatconverts';
import { ga4WindowTotal } from './tracked-pages-ga4';
import { createTrackedPageQueriesHandler, createTrackedPagesHandler, type TrackedPagesDb } from './tracked-pages-route';
import { loadTrackedPages } from './tracked-pages-load';

const org = '11111111-1111-4111-8111-111111111111';
const client = '44444444-4444-4444-8444-444444444444';

function queryResult(data: unknown, error: { message?: string; code?: string } | null = null, filters?: Record<string, unknown>) {
    const api: SearchQuery & PromiseLike<{ error: { message?: string; code?: string } | null }> = {
        eq(column, value) { if (filters) filters[column] = value; return api; },
        gte() { return api; },
        lte() { return api; },
        in(column, values) { if (filters) filters[column] = values; return api; },
        ilike(column, pattern) { if (filters) filters[column] = pattern; return api; },
        order() { return api; },
        async range() { return { data: Array.isArray(data) ? data : [], error }; },
        async maybeSingle() { return { data: Array.isArray(data) ? data[0] ?? null : data, error }; },
        then(resolve, reject) { return Promise.resolve({ error }).then(resolve, reject); },
    };
    return api;
}

function adminFor(options: {
    domain?: string | null;
    siteUrl?: string | null;
    tracked?: Record<string, unknown>[];
    published?: Record<string, unknown>[];
    days?: Record<string, unknown>[];
    facts?: Record<string, unknown>[];
    filters?: Record<string, Record<string, unknown>>;
    factError?: boolean;
    ga4Query?: () => SearchQuery;
    profileQuery?: () => SearchQuery;
    leadsQuery?: () => SearchQuery;
    deliverable?: Record<string, unknown> | null;
    writes?: Record<string, unknown>[];
}): TrackedPagesDb {
    return {
        from(table: string) {
            const writes = options.writes ?? [];
            return {
                select() {
                    const filters = options.filters ? (options.filters[table] = {}) : undefined;
                    if (table === 'clients') return queryResult({ domain: options.domain ?? null });
                    if (table === 'client_integrations') return queryResult(options.siteUrl ? { site_url: options.siteUrl } : null);
                    if (table === 'client_tracked_pages') return queryResult(options.tracked ?? [], null, filters);
                    if (table === 'deliverables') return queryResult(options.deliverable ?? options.published ?? []);
                    if (table === 'client_tracked_page_views') return queryResult([]);
                    if (table === 'client_whatconverts_profiles' && options.profileQuery) return options.profileQuery();
                    if (table === 'whatconverts_leads' && options.leadsQuery) return options.leadsQuery();
                    if (table === 'ga4_landing_page_days' && options.ga4Query) return options.ga4Query();
                    if (table === 'gsc_history_days') return queryResult(options.days ?? [], null, filters);
                    if (table === 'gsc_history_facts') return queryResult(options.facts ?? [], options.factError ? { message: 'database error' } : null, filters);
                    return queryResult([]);
                },
                insert(values: unknown) {
                    writes.push({ table, op: 'insert', values });
                    return Promise.resolve({ error: null });
                },
                upsert(values: unknown) {
                    writes.push({ table, op: 'upsert', values });
                    return Promise.resolve({ error: null });
                },
                update(values: unknown) {
                    writes.push({ table, op: 'update', values });
                    return queryResult(null);
                },
                delete() {
                    writes.push({ table, op: 'delete' });
                    return queryResult(null);
                },
            };
        },
    };
}

function handler(admin: TrackedPagesDb, role = 'member') {
    return createTrackedPagesHandler({
        authorize: async () => ({ ok: true, organizationId: org, clientId: client, role }),
        load: input => loadTrackedPages(input, admin),
        admin: () => admin,
        now: () => new Date('2026-12-19T18:00:00.000Z'),
    });
}

function post(body: unknown, origin = 'https://app.test') {
    return new Request('https://app.test/api/search-reporting/tracked-pages?clientId=' + client, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
}

test('a non-Luxurious client can load tracked pages and falls back to the GSC property when domain is missing', async () => {
    const api = handler(adminFor({
        domain: null,
        siteUrl: 'https://www.12voltpower.com/',
        tracked: [{ page_key: '12voltpower.com/inverter-chargers', title: 'Inverter Chargers', page_type: 'Other', tracking_mode: 'optimization', event_date: '2026-11-01' }],
    }));
    const response = await api.GET(new Request('https://app.test/api/search-reporting/tracked-pages?clientId=' + client));
    assert.equal(response.status, 200);
    const body = await response.json() as { domain: string; domainNeeded: boolean; tracked: { page_key: string }[] };
    assert.equal(body.domain, '12voltpower.com');
    assert.equal(body.domainNeeded, false);
    assert.equal(body.tracked[0]?.page_key, '12voltpower.com/inverter-chargers');
});

test('missing client domain and GSC property returns a domain-needed state instead of crashing', async () => {
    const api = handler(adminFor({ domain: null, siteUrl: null, tracked: [] }));
    const response = await api.GET(new Request('https://app.test/api/search-reporting/tracked-pages?clientId=' + client));
    assert.equal(response.status, 200);
    const body = await response.json() as { domainNeeded: boolean; results: { connected: boolean } };
    assert.equal(body.domainNeeded, true);
    assert.equal(body.results.connected, false);
});

test('adding a URL accepts the client host and rejects a cross-domain URL', async () => {
    const writes: Record<string, unknown>[] = [];
    const api = handler(adminFor({ domain: 'https://www.12voltpower.com/', writes }));
    const accepted = await api.POST(post({
        action: 'add-url',
        url: 'https://www.12voltpower.com/inverter-chargers/',
        title: 'Inverter Chargers',
        pageType: 'Other',
        trackingMode: 'optimization',
        eventDate: '2026-11-01',
    }));
    assert.equal(accepted.status, 200);
    const rejected = await api.POST(post({
        action: 'add-url',
        url: 'https://luxurioushvacinc.com/our-services/heating',
        title: 'Heating',
        pageType: 'Service page',
        trackingMode: 'launch',
        eventDate: '2026-11-01',
    }));
    assert.equal(rejected.status, 422);
    const subdomain = await api.POST(post({
        action: 'add-url',
        url: 'https://blog.12voltpower.com/inverter-chargers',
        title: 'Blog',
        pageType: 'Blog post',
        trackingMode: 'optimization',
        eventDate: '2026-11-01',
    }));
    assert.equal(subdomain.status, 422);
    assert.equal(writes.some(write => write.op === 'upsert'), true);
});

test('adding from a published deliverable stays on the client domain and defaults to launch', async () => {
    const writes: Record<string, unknown>[] = [];
    const api = handler(adminFor({
        domain: '12voltpower.com',
        writes,
        deliverable: {
            title: 'Inverter Chargers',
            subtype: 'service_page',
            published_url: 'https://www.12voltpower.com/inverter-chargers/',
            delivered_on: '2026-11-01T00:00:00.000Z',
        },
    }));
    const accepted = await api.POST(post({ action: 'add', id: 'deliv-1' }));
    assert.equal(accepted.status, 200);
    const upsert = writes.find(write => write.op === 'upsert') as { values?: { tracking_mode?: string; event_date?: string; page_key?: string } };
    assert.equal(upsert?.values?.page_key, '12voltpower.com/inverter-chargers');
    assert.equal(upsert?.values?.tracking_mode, 'launch');
    assert.equal(upsert?.values?.event_date, '2026-11-01');

    const foreign = handler(adminFor({
        domain: '12voltpower.com',
        deliverable: {
            title: 'Heating',
            subtype: 'service_page',
            published_url: 'https://luxurioushvacinc.com/our-services/heating',
            delivered_on: '2026-11-01',
        },
    }));
    assert.equal((await foreign.POST(post({ action: 'add', id: 'deliv-2' }))).status, 422);
});

test('saved views reject page keys from another domain', async () => {
    const api = handler(adminFor({ domain: '12voltpower.com' }));
    const response = await api.POST(post({
        action: 'save',
        name: 'Chargers',
        keys: ['luxurioushvacinc.com/our-services/heating'],
        type: 'All pages',
    }));
    assert.equal(response.status, 400);
});

test('add-url, saved views, and page type edits accept all eight canonical page types', async () => {
    const writes: Record<string, unknown>[] = [];
    const api = handler(adminFor({ domain: '12voltpower.com', writes }));
    for (const pageType of PAGE_TYPES) {
        const added = await api.POST(post({
            action: 'add-url',
            url: `https://www.12voltpower.com/${pageType.toLowerCase().replaceAll(' ', '-')}`,
            title: pageType,
            pageType,
            trackingMode: 'optimization',
            eventDate: '2026-11-01',
        }));
        assert.equal(added.status, 200, pageType);
        const saved = await api.POST(post({
            action: 'save',
            name: pageType,
            keys: [],
            type: pageType,
        }));
        assert.equal(saved.status, 200, pageType);
        const edited = await api.POST(post({
            action: 'edit',
            key: '12voltpower.com/inverter-chargers',
            pageType,
        }));
        assert.equal(edited.status, 200, pageType);
    }
    const upserts = writes.filter(write => write.op === 'upsert') as { values?: { page_type?: string } }[];
    const inserts = writes.filter(write => write.op === 'insert') as { values?: { page_type?: string } }[];
    const updates = writes.filter(write => write.op === 'update') as { values?: { page_type?: string } }[];
    assert.deepEqual(upserts.map(write => write.values?.page_type), [...PAGE_TYPES]);
    assert.deepEqual(inserts.map(write => write.values?.page_type), [...PAGE_TYPES]);
    assert.deepEqual(updates.map(write => write.values?.page_type), [...PAGE_TYPES]);
    assert.equal((await api.POST(post({ action: 'save', name: 'All', keys: [], type: 'All pages' }))).status, 200);
    assert.equal((await api.POST(post({ action: 'save', name: 'Bad', keys: [], type: 'Homepage' }))).status, 400);
});

test('editing page type on an existing row preserves tracking mode and dates', async () => {
    const writes: Record<string, unknown>[] = [];
    const api = handler(adminFor({
        domain: '12voltpower.com',
        writes,
        tracked: [{
            page_key: '12voltpower.com/inverter-chargers',
            title: 'Inverter Chargers',
            page_type: 'Other',
            tracking_mode: 'optimization',
            event_date: '2026-11-01',
            launch_date: '2026-10-15',
        }],
    }));
    const response = await api.POST(post({
        action: 'edit',
        key: '12voltpower.com/inverter-chargers',
        pageType: 'Product page',
    }));
    assert.equal(response.status, 200);
    const update = writes.find(write => write.op === 'update') as { values?: Record<string, unknown> };
    assert.deepEqual(update?.values, { page_type: 'Product page' });
    assert.equal('tracking_mode' in (update?.values ?? {}), false);
    assert.equal('event_date' in (update?.values ?? {}), false);
    assert.equal('launch_date' in (update?.values ?? {}), false);
});

test('editing page type rejects invalid types and blocks viewers', async () => {
    const writes: Record<string, unknown>[] = [];
    const member = handler(adminFor({ domain: '12voltpower.com', writes }));
    assert.equal((await member.POST(post({
        action: 'edit',
        key: '12voltpower.com/inverter-chargers',
        pageType: 'Homepage',
    }))).status, 400);
    assert.equal((await member.POST(post({
        action: 'edit',
        key: '12voltpower.com/inverter-chargers',
        pageType: 'service_page',
    }))).status, 400);
    assert.equal(writes.some(write => write.op === 'update'), false);
    const viewer = handler(adminFor({ domain: '12voltpower.com', writes }), 'viewer');
    assert.equal((await viewer.POST(post({
        action: 'edit',
        key: '12voltpower.com/inverter-chargers',
        pageType: 'Hub page',
    }))).status, 403);
    assert.equal(writes.some(write => write.op === 'update'), false);
});

test('adds are rejected cleanly when the client domain cannot be resolved', async () => {
    const api = handler(adminFor({ domain: null, siteUrl: null }));
    const response = await api.POST(post({
        action: 'add-url',
        url: 'https://www.12voltpower.com/inverter-chargers/',
        title: 'Inverter Chargers',
        pageType: 'Other',
        trackingMode: 'optimization',
        eventDate: '2026-11-01',
    }));
    assert.equal(response.status, 422);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'Client domain needed');
});

test('a team member can set, edit, and clear a tracked page launch date', async () => {
    const writes: Record<string, unknown>[] = [];
    const api = handler(adminFor({ domain: 'example-hvac.test', writes }));
    assert.equal((await api.POST(post({ action: 'set_date', key: 'example-hvac.test/services/heating', launchDate: '2026-11-02' }))).status, 200);
    assert.equal((await api.POST(post({ action: 'set_date', key: 'example-hvac.test/services/heating', launchDate: '2026-11-10' }))).status, 200);
    assert.equal((await api.POST(post({ action: 'set_date', key: 'example-hvac.test/services/heating', launchDate: null }))).status, 200);
    assert.deepEqual(writes.filter(write => write.op === 'update').map(write => (write.values as { launch_date?: string | null }).launch_date), ['2026-11-02', '2026-11-10', null]);
});

test('a viewer cannot set a tracked page launch date', async () => {
    const api = handler(adminFor({ domain: 'example-hvac.test' }), 'viewer');
    assert.equal((await api.POST(post({ action: 'set_date', key: 'example-hvac.test/services/heating', launchDate: '2026-11-02' }))).status, 403);
});

test('an invalid launch date is rejected before the row is updated', async () => {
    const writes: Record<string, unknown>[] = [];
    const api = handler(adminFor({ domain: 'example-hvac.test', writes }));
    assert.equal((await api.POST(post({ action: 'set_date', key: 'example-hvac.test/services/heating', launchDate: '2026-13-40' }))).status, 400);
    assert.equal((await api.POST(post({ action: 'set_date', key: 'example-hvac.test/services/heating', launchDate: 'Nov 2' }))).status, 400);
    assert.equal(writes.some(write => write.op === 'update'), false);
});

test('viewers and foreign origins cannot edit tracked pages', async () => {
    const viewer = handler(adminFor({ domain: 'example.com' }), 'viewer');
    assert.equal((await viewer.POST(post({ action: 'remove', key: 'example.com/page' }))).status, 403);
    const member = handler(adminFor({ domain: 'example.com' }));
    assert.equal((await member.POST(post({ action: 'remove', key: 'example.com/page' }, 'https://evil.test'))).status, 403);
});

test('history reads page-grain facts and records imported zero days', async () => {
    const loaded = await loadTrackedPages({
        organizationId: org,
        clientId: client,
        role: 'member',
        now: new Date('2026-12-19T18:00:00.000Z'),
    }, adminFor({
        domain: 'example.com',
        siteUrl: 'sc-domain:example.com',
        tracked: [{ page_key: 'example.com/inverters', title: 'Inverters', page_type: 'Other', tracking_mode: 'optimization', event_date: '2026-12-10' }],
        days: [
            { id: 'day-1', data_date: '2026-12-09', is_incomplete: false, page_limited: false },
            { id: 'day-2', data_date: '2026-12-10', is_incomplete: false, page_limited: false },
        ],
        facts: [
            { day_id: 'day-1', grain: 'page', page: 'https://www.example.com/inverters/', clicks: 2, impressions: 20, position: 5, surface: 'organic' },
        ],
    }));
    assert.equal(loaded.results.connected, true);
    assert.deepEqual(loaded.results.daily['example.com/inverters'], [
        { date: '2026-12-09', clicks: 2, impressions: 20, position: 5 },
        { date: '2026-12-10', clicks: 0, impressions: 0, position: null },
    ]);
});

const loadInput = { organizationId: org, clientId: client, role: 'viewer', now: new Date('2026-12-19T18:00:00Z') };
const optimized = { page_key: 'example.com/inverters', title: 'Inverters', page_type: 'Other', tracking_mode: 'optimization', event_date: '2026-10-15' };
const launched = { page_key: 'example.com/', title: 'Home', page_type: 'Other', tracking_mode: 'launch', launch_date: '2026-10-15' };

test('GA4 reads are scoped, bounded and paginated for the same before, after and launch windows', async () => {
    const filters: Record<string, unknown> = {};
    const offsets: number[] = [];
    const rows = [
        ...Array.from({ length: 1000 }, () => ({ day: '2026-10-01', landing_page_norm: '/inverters', key_events: null })),
        { day: '2026-09-30', landing_page_norm: '/inverters', key_events: 100 },
        { day: '2026-10-01', landing_page_norm: '/inverters', key_events: 2 },
        { day: '2026-10-14', landing_page_norm: '/inverters', key_events: 3 },
        { day: '2026-10-15', landing_page_norm: '/inverters', landing_page_raw: '/Inverters/?q=1', key_events: 4 },
        { day: '2026-10-28', landing_page_norm: '/inverters', key_events: 6 },
        { day: '2026-10-29', landing_page_norm: '/inverters', key_events: 200 },
        { day: '2026-10-14', landing_page_norm: '/', key_events: 20 },
        { day: '2026-10-15', landing_page_norm: '/', key_events: 0 },
        { day: '2026-10-28', landing_page_norm: '/', key_events: 7 },
        { day: '2026-10-29', landing_page_norm: '/', key_events: 80 },
    ];
    const { results } = await loadTrackedPages(loadInput, adminFor({
        domain: 'example.com', siteUrl: 'sc-domain:example.com', tracked: [optimized, launched],
        ga4Query() {
            const query = queryResult(rows, null, filters);
            query.gte = (column, value) => { filters['gte.' + column] = value; return query; };
            query.lte = (column, value) => { filters['lte.' + column] = value; return query; };
            query.range = async (from, to) => {
                offsets.push(from);
                return { data: rows.slice(from, to + 1), error: null };
            };
            return query;
        },
    }));
    assert.equal(filters.organization_id, org);
    assert.equal(filters.client_id, client);
    assert.equal(filters['gte.day'], '2026-07-17');
    assert.equal(filters['lte.day'], '2026-12-19');
    assert.ok((filters.landing_page_norm as string[]).includes('/inverters'));
    assert.ok((filters.landing_page_norm as string[]).includes('/'));
    assert.deepEqual(offsets, [0, 1000]);
    const daily = (key: string) => new Map(results.ga4Daily[key].map(row => [row.date, row]));
    const windows = beforeAfterWindows(optimized.event_date, 14)!;
    assert.equal(ga4WindowTotal(daily(optimized.page_key), eachDate(windows.preStart, windows.preEnd)), 5);
    assert.equal(ga4WindowTotal(daily(optimized.page_key), eachDate(windows.postStart, windows.postEnd)), 10);
    const launch = launchWindow(launched.launch_date, 14)!;
    assert.equal(ga4WindowTotal(daily(launched.page_key), eachDate(launch.start, launch.end)), 7);
});

test('GA4 stays sparse with no sync, no page measurement on a synced day, null events or a measured zero', async () => {
    for (const rows of [[], [
        { day: '2026-10-15', landing_page_norm: '/', key_events: 0 },
        { day: '2026-10-16', landing_page_norm: '/inverters', key_events: null },
    ]]) {
        const { results } = await loadTrackedPages(loadInput, adminFor({
            domain: 'example.com', tracked: [optimized, launched], ga4Query: () => queryResult(rows),
        }));
        assert.equal(results.connected, false); // GSC connectivity does not gate GA4.
        const total = (pageKey: string) => ga4WindowTotal(
            new Map(results.ga4Daily[pageKey]?.map(row => [row.date, row])), ['2026-10-15', '2026-10-16'],
        );
        assert.equal(total(optimized.page_key), null);
        assert.equal(total(launched.page_key), rows.length ? 0 : null);
    }
});

test('GA4 failure after the first batch discards partial events and preserves GSC history', async () => {
    const rows = Array.from({ length: 1000 }, () => ({ day: '2026-10-15', landing_page_norm: '/', key_events: 1 }));
    let reads = 0;
    const { results } = await loadTrackedPages(loadInput, adminFor({
        domain: 'example.com', siteUrl: 'sc-domain:example.com', tracked: [launched],
        days: [{ id: 'day', data_date: '2026-10-15' }],
        facts: [{ day_id: 'day', grain: 'page', page: 'https://example.com/', clicks: 7, impressions: 25, position: 4 }],
        ga4Query: () => ++reads === 1 ? queryResult(rows) : queryResult([], { message: 'read failed' }),
    }));
    assert.equal(reads, 2);
    assert.deepEqual(results.ga4Daily, {});
    assert.equal(results.daily[launched.page_key][0].clicks, 7);
    assert.ok(results.verdicts[launched.page_key]);
});

test('tracked pages compare organic traffic to other pages on the same property, excluding self and GBP', async () => {
    const days = Array.from({ length: 14 }, (_, i) => ({
        id: 'day-' + i, data_date: '2026-12-' + String(i + 1).padStart(2, '0'),
    }));
    const loaded = await loadTrackedPages({
        organizationId: org, clientId: client, role: 'viewer', now: new Date('2026-12-15T18:00:00Z'),
    }, adminFor({
        domain: 'example.com', siteUrl: 'sc-domain:example.com',
        tracked: [{ page_key: 'example.com/a', title: 'A', page_type: 'Other', tracking_mode: 'launch', launch_date: '2026-12-01' }],
        days,
        facts: days.flatMap(({ id }) => [
            { day_id: id, grain: 'page', page: 'https://www.example.com/a/', clicks: 40, impressions: 1000, position: 5 },
            { day_id: id, grain: 'page', page: 'https://example.com/b', clicks: 10, impressions: 100, position: 5 },
            { day_id: id, grain: 'page', page: 'https://example.com/c', clicks: 0, impressions: 1000, position: 5, surface: 'gbp_link' },
        ]),
    }));
    const result = loaded.results.verdicts['example.com/a'];
    assert.equal(result.verdict, 'Needs CTR fix');
    assert.equal(result.checkpoint, 14);
    assert.match(result.reason, /4%.*10%/);
});

const key = 'example.com/heating';
function queryRequest(overrides: Record<string, string> = {}) {
    const params = new URLSearchParams({ clientId: client, key, window: '14', mode: 'optimization', date: '2026-10-15', ...overrides });
    return new Request('https://app.test/api/search-reporting/tracked-pages/queries?' + params);
}

function queryHandler(admin: TrackedPagesDb) {
    return createTrackedPageQueriesHandler({
        authorize: async id => id === client
            ? { ok: true, organizationId: org, clientId: client, role: 'viewer' }
            : { ok: false, status: 403, error: 'Denied' },
        admin: () => admin,
    });
}

test('query reads require membership, a scoped tracked page, and a valid date, window and mode', async () => {
    const filters: Record<string, Record<string, unknown>> = {};
    const get = queryHandler(adminFor({ siteUrl: 'sc-domain:example.com', filters }));
    for (const clientId of ['', 'different-client']) {
        assert.equal((await get(queryRequest({ clientId }))).status, 404);
    }
    assert.deepEqual(filters, {});
    for (const invalid of [{ window: '28' }, { mode: 'invalid' }, { date: '2026-02-31' }, { date: '' }, { key: '' }]) {
        assert.equal((await get(queryRequest(invalid))).status, 400);
    }
    assert.equal((await get(queryRequest({ key: 'other.example.com/heating' }))).status, 422);
    assert.equal((await queryHandler(adminFor({}))(queryRequest())).status, 422);
    assert.equal((await get(queryRequest())).status, 404);
    assert.deepEqual(filters.client_tracked_pages, { client_id: client, page_key: key });
    assert.equal(filters.gsc_history_days, undefined);
});

test('viewers get only organic query_page rows for the exact page and scoped complete days', async () => {
    const filters: Record<string, Record<string, unknown>> = {};
    const fact = { day_id: 'd1', grain: 'query_page', query: 'heating', page: 'https://www.example.com/Heating/?ref=1', clicks: '3', impressions: '30', position: '4.5', surface: 'organic' };
    const get = queryHandler(adminFor({
        filters, siteUrl: 'sc-domain:example.com', tracked: [{ page_key: key }],
        days: [{ id: 'd1', data_date: '2026-10-15' }, { id: 'd2', data_date: '2026-10-16', is_incomplete: true }],
        facts: [
            fact, { ...fact, day_id: 'd2' }, { ...fact, day_id: 'foreign' }, { ...fact, grain: 'page' },
            { ...fact, page: 'https://example.com/heating-repair' }, { ...fact, surface: 'gbp_link' },
        ],
    }));
    const response = await get(queryRequest({ mode: 'launch' }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body = await response.json();
    assert.equal(body.queries.length, 1);
    assert.deepEqual(body.queries[0].post, { clicks: 3, impressions: 30, ctr: 0.1, position: 4.5 });
    assert.equal(body.queries[0].delta.position, null);
    assert.deepEqual(filters.gsc_history_days, { organization_id: org, client_id: client, property: 'sc-domain:example.com', search_type: 'web' });
    assert.deepEqual(filters.gsc_history_facts, { day_id: ['d1'], grain: ['query_page'], page: '%example.com/heating%' });
});

test('no query history returns an empty list, but a failed fact read is retryable', async () => {
    const input = { siteUrl: 'sc-domain:example.com', tracked: [{ page_key: key }], days: [{ id: 'd1', data_date: '2026-10-15' }] };
    const empty = await queryHandler(adminFor(input))(queryRequest());
    assert.deepEqual((await empty.json()).queries, []);
    const failure = await queryHandler(adminFor({ ...input, factError: true }))(queryRequest());
    assert.equal(failure.status, 503);
    assert.doesNotMatch(await failure.text(), /database error/);
});

const wcProfile = { profile_id: 42, sync_status: 'ok', synced_ranges: [
    { startDateIso: '2026-10-01T07:00:00Z', endDateIso: '2026-10-29T07:00:00Z' },
] };
const wcLead = { organization_id: org, client_id: client, profile_id: 42, page_key: optimized.page_key,
    lead_id: 1, lead_date_pt: '2026-10-15', lead_type: 'Phone Call', is_qualified_call: true, channel_bucket: 'organic' };

test('WhatConverts scopes organic leads, excludes GBP and returns covered page counts only', async () => {
    const profileFilters = {};
    const filters: Record<string, unknown> = {};
    const offsets: number[] = [];
    const rows = [
        ...Array.from({ length: 1000 }, () => wcLead), // One ID even across batches.
        wcLead,
        { ...wcLead, lead_id: 2, is_qualified_call: false },
        { ...wcLead, lead_id: 3, lead_type: 'Web Form' },
        { ...wcLead, lead_id: 4, lead_type: 'Text Message' },
        { ...wcLead, lead_id: 5, channel_bucket: 'gbp' },
        { ...wcLead, lead_id: 6, channel_bucket: 'paid' },
        { ...wcLead, lead_id: 7, page_key: 'example.com/untracked' },
        { ...wcLead, lead_id: 8, profile_id: 99 },
        { ...wcLead, lead_id: 9, client_id: 'foreign' },
        { ...wcLead, lead_id: 10, organization_id: 'foreign' },
        { ...wcLead, lead_id: 11, lead_date_pt: '2026-10-29' },
    ];
    const api = handler(adminFor({
        domain: 'example.com', tracked: [optimized, launched],
        profileQuery: () => queryResult(wcProfile, null, profileFilters),
        leadsQuery() {
            const query = queryResult([], null, filters);
            query.gte = (column, value) => { filters['gte.' + column] = value; return query; };
            query.lte = (column, value) => { filters['lte.' + column] = value; return query; };
            query.range = async (from, to) => {
                offsets.push(from);
                return { data: rows.slice(from, to + 1), error: null };
            };
            return query;
        },
    }));
    const response = await api.GET(new Request('https://app.test/api/search-reporting/tracked-pages?clientId=' + client));
    assert.equal(response.status, 200);
    const payload = await response.json() as Awaited<ReturnType<typeof loadTrackedPages>>;
    const { results } = payload;
    assert.equal('calendarEnd' in payload, false);
    assert.deepEqual(profileFilters, { organization_id: org, client_id: client });
    assert.deepEqual(filters, { ...profileFilters, profile_id: 42, channel_bucket: 'organic',
        page_key: [optimized.page_key, launched.page_key], 'gte.lead_date_pt': '2026-07-17', 'lte.lead_date_pt': '2026-12-19' });
    assert.deepEqual(offsets, [0, 1000]);
    const wc = results.whatConverts;
    const counts = { calls: 2, qualifiedCalls: 1, forms: 1, textMessages: 1 };
    assert.deepEqual(wc, { syncStatus: 'ok', coveredDates: eachDate('2026-10-01', '2026-10-28'),
        daily: { [optimized.page_key]: [{ date: '2026-10-15', ...counts }], [launched.page_key]: [] } });
    const total = (key: string, start: string, end: string) => whatConvertsWindowTotal(
        new Map(wc.daily[key].map(row => [row.date, row])), new Set(wc.coveredDates), eachDate(start, end));
    const zero = { calls: 0, qualifiedCalls: 0, forms: 0, textMessages: 0 };
    const windows = beforeAfterWindows(optimized.event_date, 14)!;
    assert.deepEqual(total(optimized.page_key, windows.preStart, windows.preEnd), zero);
    assert.deepEqual(total(optimized.page_key, windows.postStart, windows.postEnd), counts);
    const launch = launchWindow(launched.launch_date, 14)!;
    assert.deepEqual(total(launched.page_key, launch.start, launch.end), zero);
    assert.equal(total(optimized.page_key, launch.start, '2026-10-29'), null);
});

test('a mid-day WhatConverts sync covers yesterday Pacific and leaves today incomplete', async () => {
    const { results } = await loadTrackedPages(loadInput, adminFor({
        domain: 'example.com', tracked: [optimized], leadsQuery: () => queryResult([]),
        profileQuery: () => queryResult({ ...wcProfile, synced_ranges: [
            { startDateIso: '2026-11-19T18:00:00Z', endDateIso: '2026-12-19T18:00:00Z' },
        ] }),
    }));
    const wc = results.whatConverts;
    assert.equal(wc.coveredDates.includes('2026-12-18'), true);
    assert.equal(wc.coveredDates.includes('2026-12-19'), false);
});

test('WhatConverts rejects partial Pacific days and gaps, even with leads', async () => {
    const { results } = await loadTrackedPages(loadInput, adminFor({
        domain: 'example.com', tracked: [optimized], leadsQuery: () => queryResult([wcLead]),
        profileQuery: () => queryResult({ ...wcProfile, synced_ranges: [
            { startDateIso: '2026-10-14T07:00:00Z', endDateIso: '2026-10-15T17:00:00Z' },
            { startDateIso: '2026-10-15T17:00:01Z', endDateIso: '2026-10-17T07:00:00Z' },
        ] }),
    }));
    const wc = results.whatConverts;
    assert.deepEqual(wc.coveredDates, ['2026-10-14', '2026-10-16']);
    assert.deepEqual(wc.daily[optimized.page_key], []);
    assert.equal(whatConvertsWindowTotal(new Map(), new Set(wc.coveredDates), eachDate('2026-10-14', '2026-10-16')), null);
});

test('WhatConverts skips lead reads for unmapped, never synced, invalid and failed profiles', async () => {
    for (const status of ['unmapped', 'never_synced', 'invalid_profile_410', 'error']) {
        let reads = 0;
        const { results } = await loadTrackedPages(loadInput, adminFor({
            domain: 'example.com', tracked: [optimized],
            profileQuery: () => queryResult(status === 'unmapped' ? null : { ...wcProfile, sync_status: status }),
            leadsQuery: () => { reads++; return queryResult([wcLead]); },
        }));
        assert.equal(reads, 0);
        assert.deepEqual(results.whatConverts, { syncStatus: status, daily: {}, coveredDates: [] });
    }
});

test('missing migration 190 and failed WhatConverts batches preserve GSC and GA4', async () => {
    for (const failure of ['42P01', 'PGRST205', 'second batch', 'exception']) {
        let reads = 0;
        const api = handler(adminFor({
            domain: 'example.com', siteUrl: 'sc-domain:example.com', tracked: [optimized],
            days: [{ id: 'day', data_date: '2026-10-15' }],
            facts: [{ day_id: 'day', grain: 'page', page: 'https://example.com/inverters', clicks: 7, impressions: 25, position: 4 }],
            ga4Query: () => queryResult([{ day: '2026-10-15', landing_page_norm: '/inverters', key_events: 3 }]),
            profileQuery: () => failure === '42P01' ? queryResult(null, { code: failure }) : queryResult(wcProfile),
            leadsQuery: () => {
                if (failure === 'exception') throw Error('read failed');
                if (failure === 'second batch' && ++reads === 1) return queryResult(Array(1000).fill(wcLead));
                return queryResult([], { code: failure });
            },
        }));
        const response = await api.GET(new Request('https://app.test/api/search-reporting/tracked-pages?clientId=' + client));
        assert.equal(response.status, 200);
        const { results } = await response.json();
        if (failure === 'second batch') assert.equal(reads, 2);
        assert.deepEqual(results.whatConverts, { syncStatus: 'unavailable', daily: {}, coveredDates: [] });
        assert.equal(results.daily[optimized.page_key][0].clicks, 7);
        assert.equal(results.ga4Daily[optimized.page_key][0].keyEvents, 3);
    }
});

test('domainless lead tracking requires a matching organic page from the current client profile', async () => {
    const filters: Record<string, unknown> = {};
    const writes: Record<string, unknown>[] = [];
    const pageKey = 'example.test/service';
    const body = { action: 'add-url', url: 'https://example.test/Service', title: '/Service', pageType: 'Other',
        eventDate: '2026-12-18', leadPageKey: pageKey };
    const admin = adminFor({ writes, profileQuery: () => queryResult({ profile_id: 42 }),
        leadsQuery: () => queryResult([{ page_key: pageKey }], null, filters) });
    assert.equal((await handler(admin, 'viewer').POST(post(body))).status, 403);
    assert.equal((await handler(adminFor({ writes })).POST(post(body))).status, 422);
    assert.equal((await handler(admin).POST(post({ ...body, url: 'https://other.test/service' }))).status, 422);
    assert.equal((await handler(admin).POST(post(body))).status, 200);
    assert.deepEqual(filters, { organization_id: org, client_id: client, profile_id: 42, page_key: pageKey,
        channel_bucket: 'organic', spam: false, duplicate: false });
    assert.equal(writes.length, 1);
});
