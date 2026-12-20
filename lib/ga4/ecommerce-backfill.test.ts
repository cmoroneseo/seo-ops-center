import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { GoogleAuthError } from '@/lib/sync/token';
import { createEcommerceBackfillHandler } from './ecommerce-backfill';

type Deps = Parameters<typeof createEcommerceBackfillHandler>[0];
type Report = Parameters<Deps['postReport']>[2];
const property = 'properties/123';
const active = { property_id: property, sync_status: 'active' };
const origin = 'https://local.test';
const now = '2026-11-02T07:30:00Z';
const empty = { status: 200, body: { rows: [] } };

function sales(body: Report) {
    const { startDate, endDate } = body.dateRanges[0];
    const dimension = body.dimensions[2]?.name;
    const detail = dimension === 'itemName' ? ['Boots'] : dimension ? ['/Boots/?size=m'] : [];
    const row = (day: string, channel: string) => ({
        dimensionValues: [day.replaceAll('-', ''), channel, ...detail].map(value => ({ value })),
        metricValues: [{ value: '2' }, { value: '9.75' }],
    });
    return { status: 200, body: { rows: [
        row(startDate, 'Organic Search'), row(endDate, 'AI Assistant'), row(startDate, 'Paid Search'),
    ] } };
}

function setup(options: {
    deps?: Partial<Deps>;
    integration?: typeof active | null;
    schemaError?: string;
    previousSales?: boolean;
    busy?: () => boolean;
} = {}) {
    const calls: { table: string; method: string; params: URLSearchParams; body: Record<string, unknown>[] }[] = [];
    const reports: Report[] = [];
    const tokens: string[] = [];
    const db = createClient('https://db.test', 'mock', {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { fetch: async (input, init) => {
            const url = new URL(String(input));
            const table = url.pathname.split('/').at(-1)!;
            const method = init?.method ?? 'GET';
            const body = init?.body ? JSON.parse(String(init.body)) : [];
            calls.push({ table, method, params: url.searchParams, body: Array.isArray(body) ? body : [body] });
            if (table === 'client_integrations') {
                return Response.json(options.integration === null ? [] : [options.integration ?? active]);
            }
            if (table === 'ga4_sync_jobs') return Response.json(options.busy?.()
                ? [{ status: 'running', lease_until: '2026-11-02T07:31:00Z' }] : []);
            if (table === 'ga4_history_days') return Response.json([{ day: '2026-08-03', fetched_at: '2026-08-05T00:00:00Z' }]);
            if (options.schemaError) return Response.json({ code: options.schemaError }, { status: 400 });
            if (method === 'GET' && options.previousSales) return Response.json([{ day: '2026-08-03' }]);
            return Response.json([]);
        } },
    });
    const handler = createEcommerceBackfillHandler({
        manager: async id => id === 'input'
            ? { ok: true, organizationId: 'org', clientId: 'client' }
            : { ok: false, status: 403, error: 'Forbidden' },
        enabled: id => id === 'org',
        now: () => new Date(now),
        db: () => db,
        getToken: async (id, service) => {
            tokens.push(id + ':' + service);
            return { token: 'mock', creds: { property_id: property } };
        },
        ...options.deps,
        postReport: async (token, id, body) => {
            assert.equal(token, 'mock');
            assert.equal(id, property);
            reports.push(body);
            return options.deps?.postReport ? options.deps.postReport(token, id, body) : sales(body);
        },
    });
    const run = (from: string | null = origin) => handler(new Request(origin + '/sync', {
        method: 'POST', headers: from === null ? {} : { origin: from },
    }), { params: Promise.resolve({ id: 'input' }) });
    return { run, reports, calls, tokens, writes: () => calls.filter(call => call.method !== 'GET') };
}

test('manager denials, foreign origins and disabled organizations stop before any client data or token access', async () => {
    for (const [error, status] of [
        ['Unauthenticated', 401], ['Wrong organization', 404], ['Non-manager member', 403], ['Viewer', 403], ['Portal user', 403],
    ] as const) {
        const fixture = setup({ deps: { manager: async () => ({ ok: false, status, error }) } });
        const response = await fixture.run();
        assert.equal(response.status, status);
        assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
        assert.deepEqual(await response.json(), { error });
        assert.deepEqual([...fixture.calls, ...fixture.tokens], []);
    }
    const foreign = setup();
    assert.equal((await foreign.run('https://foreign.test')).status, 403);
    const disabled = setup({ deps: { enabled: () => false } });
    assert.equal((await disabled.run()).status, 503);
    assert.deepEqual([...foreign.calls, ...disabled.calls, ...foreign.tokens, ...disabled.tokens], []);
});

test('requires an active GA4 integration and a valid, unchanged property', async () => {
    for (const integration of [null, { ...active, sync_status: 'disconnected' }, { ...active, property_id: '' },
        { ...active, property_id: 'properties/123/other' }]) {
        const fixture = setup({ integration });
        assert.equal((await fixture.run()).status, 409);
        assert.deepEqual(fixture.tokens, []);
        assert.equal(fixture.calls[0].params.get('service'), 'eq.ga4');
    }
    const changed = setup({ deps: { getToken: async () => ({ token: 'mock', creds: { property_id: 'properties/2' } }) } });
    assert.equal((await changed.run()).status, 409);
    assert.deepEqual(changed.reports, []);
});

test('missing tokens, reauth and GA4 authorization failures give safe reconnect instructions', async () => {
    for (const deps of [
        { getToken: async () => null },
        { getToken: async () => { throw new GoogleAuthError('internal detail', 'reauth_required'); } },
        ...[401, 403].map(status => ({ postReport: async () => ({ status, body: {} }) })),
    ]) {
        const fixture = setup({ deps });
        const response = await fixture.run();
        assert.equal(response.status, 409);
        assert.match((await response.json()).error, /reconnect GA4/i);
        assert.deepEqual(fixture.writes(), []);
    }
});

test('three consecutive 30-day reports end yesterday Pacific across DST and UTC day boundaries, with no writes for non-stores', async () => {
    for (const [instant, start, end] of [
        [now, '2026-08-03', '2026-10-31'],
        ['2026-11-02T08:00:00Z', '2026-08-04', '2026-11-01'],
        ['2026-03-09T06:59:59Z', '2025-12-08', '2026-03-07'],
        ['2026-03-09T07:00:00Z', '2025-12-09', '2026-03-08'],
    ]) {
        const fixture = setup({ deps: { now: () => new Date(instant), postReport: async () => empty } });
        const response = await fixture.run(null);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
            ok: true, days: 90, start, end, dailyRows: 0, itemRows: 0, landingRows: 0, purchases: 0, revenue: 0,
        });
        const date = (offset: number) => new Date(Date.parse(start) + offset * 86400000).toISOString().slice(0, 10);
        assert.deepEqual(fixture.reports.map(body => body.dateRanges), [0, 30, 60].map(i =>
            [{ startDate: date(i), endDate: date(i + 29) }]));
        assert.deepEqual(fixture.writes(), []);
    }
});

test('publishes earned snapshots and mirrors regardless of missing or older history generations, counting only daily purchases', async () => {
    const fixture = setup();
    const response = await fixture.run();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await response.json(), {
        ok: true, days: 90, start: '2026-08-03', end: '2026-10-31',
        dailyRows: 6, itemRows: 6, landingRows: 6, purchases: 12, revenue: 58.5,
    });
    assert.deepEqual(fixture.tokens, ['client:ga4']);
    assert.equal(fixture.calls.some(c => c.table === 'ga4_history_days' || c.table === 'replace_ga4_day'), false);
    const writes = fixture.writes();
    const days = ['2026-08-03', '2026-09-01', '2026-09-02', '2026-10-01', '2026-10-02', '2026-10-31'];
    for (const table of ['ga4_ecommerce_daily', 'ga4_ecommerce_items_daily', 'ga4_ecommerce_landing_daily']) {
        const rows = writes.filter(c => c.table === table && c.method === 'POST').flatMap(c => c.body);
        assert.deepEqual(rows.map(row => row.day), days);
        assert.ok(rows.every(row => row.property === property && row.organization_id === 'org' && row.client_id === 'client'));
    }
    for (const { params } of fixture.calls.filter(c => c.method !== 'POST')) {
        assert.equal(params.get('organization_id'), 'eq.org');
        assert.equal(params.get('client_id'), 'eq.client');
    }
    const mirrors = writes.filter(c => c.table === 'ga4_landing_page_days' && c.params.has('landing_page_norm'));
    assert.deepEqual(mirrors.map(c => c.params.get('day')).sort(), days.map(day => 'eq.' + day));
    assert.deepEqual(mirrors[0].body, [{ ecommerce_purchases: 2, purchase_revenue: 9.75 }]);
});

test('an empty re-pull with previously published sales prunes all 90 days and resets the mirror', async () => {
    const fixture = setup({ previousSales: true, deps: { postReport: async () => empty } });
    assert.equal((await fixture.run()).status, 200);
    for (const table of ['ga4_ecommerce_daily', 'ga4_ecommerce_items_daily', 'ga4_ecommerce_landing_daily', 'ga4_landing_page_days']) {
        const dates = fixture.writes().filter(c => c.table === table).flatMap(c => c.params.get('day')!.slice(4, -1).split(','));
        assert.equal(new Set(dates).size, 90);
        assert.equal(dates[0], '2026-08-03');
        assert.equal(dates.at(-1), '2026-10-31');
    }
});

test('quota pause reports completed chunks and never publishes an interrupted chunk', async () => {
    for (const lowQuota of [true, false]) {
        let requests = 0;
        const fixture = setup({ deps: { postReport: async (_token, _id, body) => {
            requests++;
            if (lowQuota && requests === 3) return { status: 200, body: { rows: [], propertyQuota: { tokensPerHour: { remaining: 1 } } } };
            if (requests === 5) return { status: 429, body: {} };
            return sales(body);
        } } });
        const response = await fixture.run();
        assert.equal(response.status, 429);
        const result = await response.json();
        assert.match(result.error, /quota paused/i);
        assert.equal(result.completedChunks, 1);
        assert.equal(requests, lowQuota ? 3 : 5);
        assert.equal(fixture.writes().filter(c => c.table === 'ga4_ecommerce_daily' && c.method === 'POST').length, 1);
    }
});

test('missing schema, failed GA4 reads and thresholded results fail safely', async () => {
    const missing = setup({ schemaError: 'PGRST205' });
    const response = await missing.run();
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /SEO revenue storage is not available/);
    assert.deepEqual(missing.reports, []);
    for (const result of [{ status: 500, body: {} }, { status: 200, body: { metadata: { subjectToThresholding: true } } }]) {
        const fixture = setup({ deps: { postReport: async () => result } });
        assert.equal((await fixture.run()).status, 502);
        assert.deepEqual(fixture.writes(), []);
    }
});

test('a scheduled job claiming the property during the reports stops publication', async () => {
    let busy = false;
    const fixture = setup({ busy: () => busy, deps: { postReport: async (_token, _id, body) => {
        busy = true;
        return sales(body);
    } } });
    assert.equal((await fixture.run()).status, 409);
    assert.deepEqual(fixture.writes(), []);
});
