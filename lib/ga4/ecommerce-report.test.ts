import assert from 'node:assert/strict';
import test from 'node:test';
import type { SearchQuery, SearchReportingAdmin } from '@/lib/search-reporting/load';
import type { DailySale } from './ecommerce';
import { loadRevenue } from './ecommerce-load';
import { revenueSummary, revenueWindow, topProducts } from './ecommerce-report';
import { createRevenueHandler } from './ecommerce-route';

const now = new Date('2026-11-02T07:30:00Z'); // Nov 1, 23:30 Pacific, after the DST change.
const window = revenueWindow(now);
const sale: DailySale = { day: window.end, purchases: 2, purchase_revenue: 75, channel_group: 'organic_search' };
const paid = { ...sale, channel_group: 'paid_search' } as DailySale;

test('complete Pacific days, 90-day visibility and prior-zero deltas', () => {
    assert.deepEqual(window, { since: '2026-08-03', priorStart: '2026-09-06', priorEnd: '2026-10-03',
        start: '2026-10-04', end: '2026-10-31' });
    assert.equal(revenueSummary([paid, { ...sale, day: '2026-08-02' }, { ...sale, day: '2026-11-01' },
        { ...sale, purchases: 0 }], window), null);
    const quiet = revenueSummary([{ ...sale, day: window.since }], window)!;
    assert.deepEqual(quiet.kpis, { purchases: 0, revenue: 0, aov: null });
    assert.equal(quiet.trend.length, 28);
    assert.equal(quiet.trend[0].date, window.start);
    assert.equal(quiet.trend.at(-1)?.date, window.end);
    assert.deepEqual(revenueSummary([sale], window)?.deltas, { revenue: null, purchases: null, aov: null });
    assert.deepEqual(revenueSummary([{ ...sale, day: window.priorStart }], window)?.deltas,
        { revenue: -100, purchases: -100, aov: null });
});

test('revenue, order-weighted AOV, percentage changes and product totals combine only earned sales', () => {
    const report = revenueSummary([sale, paid, { ...sale, day: window.start, channel_group: 'ai_assistant', purchase_revenue: 25 },
        { ...sale, day: window.priorEnd, purchase_revenue: 40 }], window)!;
    assert.deepEqual(report.kpis, { revenue: 100, purchases: 4, aov: 25 });
    assert.deepEqual(report.deltas, { revenue: 150, purchases: 100, aov: 25 });
    assert.deepEqual(report.channels, { organic_search: 75, organic_shopping: 0, ai_assistant: 25 });
    assert.equal(report.trend[0].ai_assistant, 25);
    const items = [sale, paid, { ...sale, channel_group: 'organic_shopping' as const }].map(row => ({
        day: row.day, channel_group: row.channel_group, item_name: 'Boots', items_purchased: 3, item_revenue: 42.25,
    }));
    assert.deepEqual(topProducts(items), [{ name: 'Boots', units: 6, revenue: 84.5 }]);
});

function setup(options: { denied?: boolean; disabled?: boolean; code?: string; empty?: boolean; viewer?: boolean } = {}) {
    const queries: { table: string; filters: Record<string, unknown>; order: string[] }[] = [];
    const data: Record<string, unknown[]> = {
        client_integrations: [{ property_id: 'properties/7' }], clients: [{ domain: 'shop.test' }],
        ga4_ecommerce_daily: options.empty ? [paid] : [{ ...sale, sync_id: 'active' }, paid],
        ga4_ecommerce_landing_daily: [{ ...sale, landing_page_norm: '/boots', ecommerce_purchases: 2, sync_id: 'active' },
            { ...sale, landing_page_norm: '/stale', ecommerce_purchases: 1, sync_id: 'old' }],
        ga4_ecommerce_items_daily: Array.from({ length: 1001 }, () =>
            ({ ...sale, item_name: 'Boots', items_purchased: 1, item_revenue: '2.25', sync_id: 'active' })),
        client_tracked_pages: [{ page_key: 'shop.test/boots' }],
    };
    const db: SearchReportingAdmin = {
        from(table) {
            return { select() {
                const filters: Record<string, unknown> = {};
                const order: string[] = [];
                queries.push({ table, filters, order });
                const q: SearchQuery = {
                    eq(k, v) { filters[k] = v; return q; },
                    in(k, v) { filters[k] = v; return q; },
                    gte(k, v) { filters[k + 'From'] = v; return q; },
                    lte(k, v) { filters[k + 'To'] = v; return q; },
                    order(column) { order.push(column); return q; },
                    async range(from, to) {
                        const error = options.code ? { code: options.code, message: 'unavailable' } : null;
                        return { data: data[table].slice(from, to + 1), error };
                    },
                    async maybeSingle() { return { data: data[table][0], error: null }; },
                };
                return q;
            } };
        },
    };
    const get = createRevenueHandler({
        member: async () => options.denied ? { ok: false, error: 'Forbidden', status: 403 }
            : { ok: true, role: options.viewer ? 'viewer' : 'member', clientId: 'authorized', organizationId: 'org' },
        enabled: org => org === 'org' && !options.disabled,
        now: () => now, db: () => db,
    });
    return { db, queries, run: (query = '') => get(new Request('https://local.test/report' + query), { params: Promise.resolve({ id: 'input' }) }) };
}

test('all revenue ranges include the full primary key in their order, including tracked sales', async () => {
    const { db, queries } = setup();
    const report = await loadRevenue(db, { organizationId: 'org', clientId: 'authorized' }, now);
    assert.ok(report);
    await report.items();
    await report.pages();
    await report.pages(['/boots']);
    const orders = (table: string) => queries.filter(q => q.table === table).map(q => q.order);
    assert.deepEqual(orders('ga4_ecommerce_daily'), [['client_id', 'day', 'channel_group']]);
    const itemKey = ['client_id', 'day', 'channel_group', 'item_name'];
    assert.deepEqual(orders('ga4_ecommerce_items_daily'), [itemKey, itemKey]);
    const landingKey = ['client_id', 'day', 'landing_page_norm'];
    assert.deepEqual(orders('ga4_ecommerce_landing_daily'), [landingKey, landingKey]);
});

test('staff route fails closed for nonmembers, flag-off, missing schema and non-stores', async () => {
    const denied = setup({ denied: true });
    assert.equal((await denied.run()).status, 403);
    assert.equal(denied.queries.length, 0);
    const disabled = setup({ disabled: true });
    assert.deepEqual(await (await disabled.run()).json(), { available: false });
    assert.equal(disabled.queries.length, 0);
    for (const options of [{ empty: true }, ...['42P01', '42703', 'PGRST204', 'PGRST205'].map(code => ({ code }))]) {
        assert.deepEqual(await (await setup(options).run()).json(), { available: false });
    }
    assert.equal((await setup({ code: 'unrelated' }).run()).status, 503);
});

test('report scopes reads to authorized org, client and property, paginates, gates tracking and limits summary data', async () => {
    const summary = setup();
    const small = await (await summary.run('?summary=1')).json();
    assert.equal(small.kpis.revenue, 75);
    assert.deepEqual(summary.queries.map(q => q.table), ['client_integrations', 'ga4_ecommerce_daily']);
    assert.equal('pages' in small || 'products' in small || 'trend' in small, false);
    for (const viewer of [false, true]) {
        const { run, queries } = setup({ viewer });
        const response = await run();
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
        const body = await response.json();
        assert.equal(body.canTrackPages, !viewer);
        assert.deepEqual(body.products, [{ name: 'Boots', units: 1001, revenue: 2252.25 }]);
        assert.deepEqual(body.pages, [{ pageKey: 'shop.test/boots', url: 'https://shop.test/boots', tracked: true, purchases: 2, revenue: 75 }]);
        assert.doesNotMatch(JSON.stringify(body), /paid_search|sync_id|properties\/7|stale/);
        for (const { table, filters } of queries.filter(q => q.table.startsWith('ga4_'))) {
            assert.equal(filters.organization_id, 'org');
            assert.equal(filters.client_id, 'authorized');
            assert.equal(filters.property, 'properties/7');
            assert.equal(filters.dayFrom, table === 'ga4_ecommerce_daily' ? window.since : window.start);
            assert.equal(filters.dayTo, window.end);
        }
    }
});
