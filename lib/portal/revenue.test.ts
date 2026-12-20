import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { loadPortalRevenue } from './revenue';

const contact = {
    organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', clientId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    clientName: 'Private client', organizationName: 'Private agency',
};
const env = { GA4_HISTORY_ENABLED: 'true', GA4_ORG_IDS: contact.organizationId };
const now = new Date('2026-11-02T07:30:00Z'); // Still Nov 1 in Pacific time, after the fall transition.
const sale = {
    day: '2026-10-31', channel_group: 'organic_search', purchases: 2, purchase_revenue: 75,
    sync_id: 'published', property: 'properties/7', order_id: 'private', email: 'private@example.test',
};
const item = {
    day: sale.day, channel_group: sale.channel_group, item_name: 'Boots', items_purchased: 2, item_revenue: 75,
    sync_id: sale.sync_id, landing_page_norm: '/private', tracked: true,
};
const excluded = ['paid_search', 'paid_shopping', 'cross_network', 'paid_social', 'direct', 'email', 'referral'];

function fixture(options: {
    disconnected?: boolean; daily?: unknown[]; items?: unknown[]; fail?: string; code?: string;
} = {}) {
    const requests: URL[] = [];
    const rows: Record<string, unknown[]> = {
        client_integrations: options.disconnected ? [] : [{ property_id: sale.property }],
        ga4_ecommerce_daily: options.daily ?? [sale],
        ga4_ecommerce_items_daily: options.items ?? [item],
    };
    const db = createClient('https://db.example.test', 'test-key', { global: {
        fetch: async input => {
            const url = new URL(String(input));
            requests.push(url);
            const table = url.pathname.split('/').at(-1)!;
            if (table === options.fail) {
                return Response.json({ code: options.code, message: 'Private error' }, { status: 400 });
            }
            // Deliberately ignore query filters so the application guards are exercised too.
            return Response.json(rows[table]);
        },
    } });
    return { requests, load: (config = env) => loadPortalRevenue(contact, db, config, now) };
}

test('history must be enabled for this organization before any portal revenue read', async () => {
    const { load, requests } = fixture();
    assert.equal(await load({ ...env, GA4_HISTORY_ENABLED: 'false' }), null);
    assert.equal(await load({ ...env, GA4_ORG_IDS: contact.clientId }), null);
    assert.equal(requests.length, 0);
});

test('no connected property or no earned purchases in the last 90 complete Pacific days hides revenue', async () => {
    const disconnected = fixture({ disconnected: true });
    assert.equal(await disconnected.load(), null);
    assert.equal(disconnected.requests.length, 1);
    const { load, requests } = fixture({ daily: [
        ...excluded.map(channel_group => ({ ...sale, channel_group })),
        { ...sale, purchases: 0 }, { ...sale, day: '2026-08-02' }, { ...sale, day: '2026-11-01' },
    ] });
    assert.equal(await load(), null);
    assert.equal(requests.length, 2);
});

test('portal revenue uses scoped earned aggregates, published products and 28-day comparisons only', async () => {
    const { load, requests } = fixture({
        daily: [
            sale, { ...sale, day: '2026-10-04', channel_group: 'organic_shopping', purchases: 1, purchase_revenue: 35 },
            { ...sale, channel_group: 'ai_assistant', purchases: 1, purchase_revenue: 10 },
            { ...sale, day: '2026-10-03', purchase_revenue: 50 },
            ...excluded.map(channel_group => ({ ...sale, channel_group })),
        ],
        items: [
            item, { ...item, channel_group: 'ai_assistant', items_purchased: 1, item_revenue: 10 },
            { ...item, sync_id: 'unpublished', item_name: 'Stale' },
            ...excluded.map(channel_group => ({ ...item, channel_group, item_name: channel_group })),
        ],
    });
    const summary = await load();
    assert.deepEqual(requests.map(url => url.pathname), [
        '/rest/v1/client_integrations', '/rest/v1/ga4_ecommerce_daily', '/rest/v1/ga4_ecommerce_items_daily',
    ]);
    for (const { searchParams: query } of requests) {
        assert.equal(query.get('organization_id'), 'eq.' + contact.organizationId);
        assert.equal(query.get('client_id'), 'eq.' + contact.clientId);
    }
    assert.equal(requests[0].searchParams.get('service'), 'eq.ga4');
    assert.equal(requests[0].searchParams.get('select'), 'property_id:credentials->>property_id');
    for (const { searchParams: query } of requests.slice(1)) {
        assert.equal(query.get('property'), 'eq.' + sale.property);
        assert.equal(query.get('channel_group'), 'in.(organic_search,organic_shopping,ai_assistant)');
    }
    assert.equal(requests[1].searchParams.get('select'), 'day,channel_group,purchases,purchase_revenue,sync_id');
    assert.equal(requests[2].searchParams.get('select'), 'day,channel_group,item_name,items_purchased,item_revenue,sync_id');
    assert.deepEqual(requests[1].searchParams.getAll('day'), ['gte.2026-08-03', 'lte.2026-10-31']);
    assert.deepEqual(requests[2].searchParams.getAll('day'), ['gte.2026-10-04', 'lte.2026-10-31']);
    assert.ok(summary);
    assert.deepEqual(Object.keys(summary).sort(), ['channels', 'deltas', 'end', 'kpis', 'products', 'start', 'trend']);
    assert.deepEqual([summary.start, summary.end], ['2026-10-04', '2026-10-31']);
    assert.deepEqual(summary.kpis, { revenue: 120, purchases: 4, aov: 30 });
    assert.deepEqual(summary.deltas, { revenue: 140, purchases: 100, aov: 20 });
    assert.deepEqual(summary.channels, { organic_search: 75, organic_shopping: 35, ai_assistant: 10 });
    assert.equal(summary.trend.length, 28);
    assert.deepEqual(summary.trend[0], { date: summary.start, organic_search: 0, organic_shopping: 35, ai_assistant: 0 });
    assert.deepEqual(summary.trend.at(-1), { date: summary.end, organic_search: 75, organic_shopping: 0, ai_assistant: 10 });
    assert.deepEqual(summary.products, [{ name: 'Boots', units: 3, revenue: 85 }]);
    assert.doesNotMatch(JSON.stringify(summary), /private|sync|published|propert|landing|page|track|order_id|email|stale/i);
});

test('a purchase on day 90 keeps the card visible with zero current purchases and unavailable AOV', async () => {
    const summary = await fixture({ daily: [{ ...sale, day: '2026-08-03' }], items: [] }).load();
    assert.deepEqual(summary?.kpis, { revenue: 0, purchases: 0, aov: null });
    assert.deepEqual(summary?.deltas, { revenue: null, purchases: null, aov: null });
    assert.deepEqual(summary?.products, []);
});

test('only the ten highest revenue products reach the portal in descending order', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ ...item, item_name: 'Product ' + i, item_revenue: i + 1 }));
    const summary = await fixture({ items }).load();
    assert.deepEqual(summary?.products.map(product => product.revenue), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
});

test('schema errors, failed reads and thrown errors suppress the whole card', async () => {
    for (const code of ['42P01', '42703', 'PGRST205', 'PGRST204', '42501']) {
        assert.equal(await fixture({ fail: 'ga4_ecommerce_daily', code }).load(), null);
    }
    for (const fail of ['client_integrations', 'ga4_ecommerce_items_daily']) {
        assert.equal(await fixture({ fail, code: '42501' }).load(), null);
    }
    const db = { from() { throw new Error('Private error'); } } as unknown as Parameters<typeof loadPortalRevenue>[1];
    assert.equal(await loadPortalRevenue(contact, db, env, now), null);
});
