import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEcommerce, syncEcommerce } from './ecommerce-sync';
import { GA4_REPORT_ROW_LIMIT } from './sync';

const day = '2026-10-12';
const earned = ['Organic Search', 'Organic Shopping', 'AI Assistant'];
const excluded = ['Paid Search', 'Paid Shopping', 'Cross-network', 'Paid Social', 'Direct', 'Email', 'Referral',
    '(other)', '(not set)', 'organic search', 'Unassigned', 'constructor', 'Unknown'];
function row(channel: string, name?: string, count = 1, amount = 4.75) {
    return {
        dimensionValues: ['20261012', channel, ...(name ? [name] : [])].map(value => ({ value })),
        metricValues: [count, amount].map(value => ({ value: String(value) })),
    };
}
type Post = Parameters<typeof readEcommerce>[1];
const ok = (rows: ReturnType<typeof row>[], rowCount = rows.length) => ({ status: 200, body: { rows, rowCount } });

test('every request and continuation uses only the three earned channels, with independent row checks', async () => {
    const calls: string[] = [];
    const { snapshot } = await readEcommerce([day], async body => {
        assert.deepEqual(body.dimensionFilter, { filter: { fieldName: 'sessionDefaultChannelGroup',
            inListFilter: { values: earned, caseSensitive: true } } });
        assert.equal(body.limit, GA4_REPORT_ROW_LIMIT);
        assert.equal(body.returnPropertyQuota, true);
        const dims = body.dimensions.map(d => d.name);
        assert.deepEqual(dims.slice(0, 2), ['date', 'sessionDefaultChannelGroup']);
        assert.deepEqual(body.metrics.map(m => m.name), dims[2] === 'itemName'
            ? ['itemsPurchased', 'itemRevenue'] : ['ecommercePurchases', 'purchaseRevenue']);
        calls.push((dims[2] ?? 'daily') + body.offset);
        const name = dims[2] === 'itemName' ? 'Boots' : '/Boots/?size=m';
        if (body.offset) return ok([row(earned[2], name)], body.offset + 1);
        const rows = [...earned.slice(0, 2), ...excluded].map(channel => row(channel, name));
        if (dims[2]) rows.push(row(earned[0], '(not set)'), row(earned[0], '(other)'));
        return ok(rows, rows.length + 1);
    });
    assert.deepEqual(calls, ['daily0', 'daily15', 'landingPagePlusQueryString0', 'landingPagePlusQueryString17', 'itemName0', 'itemName17']);
    assert.deepEqual(snapshot?.daily.map(r => r.channel_group), ['organic_search', 'organic_shopping', 'ai_assistant']);
    assert.deepEqual(snapshot?.pages, [{ day, landing_page_norm: '/boots', ecommerce_purchases: 3, purchase_revenue: 14.25 }]);
    assert.deepEqual(snapshot?.items.map(r => [r.channel_group, r.item_name, r.items_purchased, r.item_revenue]),
        snapshot?.daily.map(r => [r.channel_group, 'Boots', 1, 4.75]));
});

test('quota and incomplete pages never publish a partial snapshot', async () => {
    for (const result of [
        { status: 429, body: {} },
        { ...ok([row(earned[0])]), body: { rows: [row(earned[0])], propertyQuota: { tokensPerProjectPerHour: { remaining: 1 } } } },
    ]) {
        let requests = 0;
        assert.deepEqual(await readEcommerce([day], async () => { requests++; return result; }), { snapshot: null, pause: 'project' });
        assert.equal(requests, 1);
    }
    await assert.rejects(readEcommerce([day], async () => ok([], 5)), /Incomplete/);
    await assert.rejects(readEcommerce([day], async () => ({ status: 500, body: {} })), /unavailable/);
    assert.equal((await readEcommerce([day], async () =>
        ({ status: 200, body: { metadata: { subjectToThresholding: true } } }))).snapshot, null);
});

const job = { clientId: 'client', organizationId: 'org', property: 'properties/1' };
const fetchedAt = '2026-10-13T14:00:00Z';
type Row = Record<string, unknown>;

function memoryDb(mirrorError?: string) {
    const tables: Record<string, Row[]> = {
        ga4_history_days: [{ organization_id: 'org', client_id: 'client', property: job.property, day, fetched_at: fetchedAt }],
        ga4_ecommerce_daily: [], ga4_ecommerce_items_daily: [], ga4_ecommerce_landing_daily: [], ga4_landing_page_days: [],
    };
    let writes = 0;
    let mirrorAttempts = 0;
    const db = { from(table: string) {
        const filters: ((row: Row) => boolean)[] = [];
        let deleting = false;
        let changes: Row | undefined;
        const query = {
            select() { return query; },
            eq(k: string, v: unknown) { filters.push(r => r[k] === v); return query; },
            neq(k: string, v: unknown) { filters.push(r => r[k] !== v); return query; },
            in(k: string, v: unknown[]) { filters.push(r => v.includes(r[k])); return query; },
            or(expression: string) {
                const columns = expression.split(',').map(filter => filter.split('.neq.0')[0]);
                filters.push(r => columns.some(k => Number(r[k]) !== 0));
                return query;
            },
            limit() { return query; },
            update(values: Row) { changes = values; return query; },
            delete() { deleting = true; return query; },
            upsert(rows: Row[], { onConflict }: { onConflict: string }) {
                writes++;
                for (const row of rows) {
                    const old = tables[table].find(r => onConflict.split(',').every(k => r[k] === row[k]));
                    if (old) Object.assign(old, row);
                    else tables[table].push(row);
                }
                return { error: null };
            },
            then(resolve: (result: unknown) => void) {
                const data = tables[table].filter(r => filters.every(f => f(r)));
                if (changes) {
                    writes++;
                    if (table === 'ga4_landing_page_days') {
                        mirrorAttempts++;
                        if (mirrorError) return resolve({ error: { code: mirrorError } });
                    }
                    for (const row of data) Object.assign(row, changes);
                }
                if (deleting) {
                    writes++;
                    tables[table] = tables[table].filter(r => !data.includes(r));
                }
                resolve({ data, error: null });
            },
        };
        return query;
    } } as unknown as SupabaseClient;
    return { db, tables, writes: () => writes, mirrorAttempts: () => mirrorAttempts };
}

test('mirror uses only accepted days and existing paths, and clears stale values on re-sync', async () => {
    const { db, tables } = memoryDb();
    const otherDay = '2026-10-11';
    const boots = { organization_id: 'org', client_id: 'client', day, landing_page_norm: '/boots',
        organic_sessions: 12, ecommerce_purchases: 0, purchase_revenue: 0 };
    const stale = { ...boots, landing_page_norm: '/old', ecommerce_purchases: 4, purchase_revenue: 15 };
    const otherClient = { ...stale, client_id: 'other', landing_page_norm: '/boots' };
    const rejected = { ...stale, day: otherDay, landing_page_norm: '/boots' };
    tables.ga4_landing_page_days.push(boots, stale, otherClient, rejected);
    const post: Post = async body => {
        if (body.dimensions.length === 2) return ok(earned.map(channel => row(channel)));
        if (body.dimensions[2].name === 'itemName') return ok([]);
        const older = row(earned[0], '/boots', 3);
        older.dimensionValues[0].value = '20261011';
        return ok([row(earned[0], '/Boots?size=m'), row(earned[1], '/boots'), row(earned[2], '/ai-only'), older]);
    };
    await syncEcommerce(db, job, [otherDay, day], fetchedAt, post);
    assert.deepEqual(tables.ga4_ecommerce_landing_daily.map(r => r.landing_page_norm), ['/boots', '/ai-only']);
    assert.equal(tables.ga4_landing_page_days.length, 4);
    assert.equal(boots.organic_sessions, 12);
    const amounts = () => tables.ga4_landing_page_days.map(r => [r.ecommerce_purchases, r.purchase_revenue]);
    assert.deepEqual(amounts(), [[2, 9.5], [0, 0], [4, 15], [4, 15]]);
    await syncEcommerce(db, job, [day], fetchedAt, async () => ok([]));
    assert.deepEqual(amounts(), [[0, 0], [0, 0], [4, 15], [4, 15]]);
});

test('missing mirror columns do not prevent snapshot publication or lose a quota pause', async () => {
    for (const code of ['42703', 'PGRST204']) {
        const { db, tables, mirrorAttempts } = memoryDb(code);
        const pause = await syncEcommerce(db, job, [day], fetchedAt, async body =>
            body.dimensions[2]?.name === 'itemName'
                ? { status: 200, body: { rows: [], propertyQuota: { tokensPerProjectPerHour: { remaining: 1 } } } }
                : ok([row(earned[0], '/boots')]));
        assert.ok(mirrorAttempts() > 0);
        assert.equal(pause, 'project');
        assert.equal(tables.ga4_ecommerce_daily[0].purchases, 1);
        assert.equal(tables.ga4_ecommerce_landing_daily[0].purchase_revenue, 4.75);
    }
});

test('empty or zero reports are one request and no writes on a non-store', async () => {
    for (const rows of [[], [row(earned[0], undefined, 0, 0)], [row(earned[0], undefined, 0, 12)], [row('Direct')]]) {
        const memory = memoryDb();
        let requests = 0;
        await syncEcommerce(memory.db, job, [day], fetchedAt, async () => { requests++; return ok(rows); });
        assert.equal(requests, 1);
        assert.equal(memory.writes(), 0);
    }
});

test('re-pulls restore exact day totals, prune disappeared rows and leave unrelated days intact', async () => {
    const { db, tables } = memoryDb();
    const interrupted = await syncEcommerce(db, job, [day], fetchedAt, async body =>
        body.dimensions.length > 2 ? { status: 429, body: null } : ok([row(earned[0])]));
    assert.equal(interrupted, 'retry');
    assert.equal(tables.ga4_ecommerce_daily.length, 0);
    const untouched = { day: '2026-10-10', organization_id: 'org', client_id: 'client' };
    tables.ga4_ecommerce_daily.push(untouched);
    let channels = earned;
    const post: Post = async body => ok(channels.map((channel, i) =>
        row(channel, body.dimensions[2]?.name === 'itemName' ? 'Boots' + i : i === 2 ? '/extra' : '/boots?x=' + i)));
    const sync = () => syncEcommerce(db, job, [day], fetchedAt, post);
    await sync();
    await sync();
    assert.equal(tables.ga4_ecommerce_daily.length, 4);
    assert.equal(tables.ga4_ecommerce_items_daily.length, 3);
    assert.equal(tables.ga4_ecommerce_landing_daily.length, 2);
    assert.equal(tables.ga4_ecommerce_landing_daily[0].ecommerce_purchases, 2);
    channels = [earned[0]];
    await sync();
    assert.equal(tables.ga4_ecommerce_items_daily.length, 1);
    assert.equal(tables.ga4_ecommerce_landing_daily.length, 1);
    assert.equal(tables.ga4_ecommerce_landing_daily[0].ecommerce_purchases, 1);
    channels = [];
    await syncEcommerce(db, job, [day], 'stale', post);
    assert.equal(tables.ga4_ecommerce_landing_daily.length, 1);
    await sync();
    assert.deepEqual(tables.ga4_ecommerce_daily, [untouched]);
    assert.deepEqual(tables.ga4_ecommerce_items_daily, []);
    assert.deepEqual(tables.ga4_ecommerce_landing_daily, []);
});
