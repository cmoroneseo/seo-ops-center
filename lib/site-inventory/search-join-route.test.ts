import assert from 'node:assert/strict';
import test from 'node:test';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createSiteSearchJoinHandler } from './search-join-route';

const request = new Request('https://app.test/api/site-inventory/search-join?clientId=requested');
const authorize = async (clientId: string | null) => {
    assert.equal(clientId, 'requested');
    return { ok: true as const, userId: 'reader', actorName: 'Reader', organizationId: 'org', clientId: 'client', role: 'viewer' as const };
};

function fakeAdmin(tables: Record<string, Record<string, unknown>[]>) {
    const reads: { table: string; filters: Record<string, unknown> }[] = [];
    const admin = {
        from(table: string) {
            const filters: Record<string, unknown> = {};
            reads.push({ table, filters });
            const rows = tables[table] ?? [];
            const query = {
                select() { return query; },
                eq(column: string, value: unknown) { filters[column] = value; return query; },
                in(column: string, value: unknown) { filters[column] = value; return query; },
                gte(column: string, value: unknown) { filters[`min_${column}`] = value; return query; },
                lte(column: string, value: unknown) { filters[`max_${column}`] = value; return query; },
                order() { return query; },
                limit() { return query; },
                async range(from: number, to: number) { return { data: rows.slice(from, to + 1), error: null }; },
                then(resolve: (result: { data: typeof rows; error: null }) => void) { resolve({ data: rows, error: null }); },
                async maybeSingle() { return { data: rows[0] ?? null, error: null }; },
            };
            return query;
        },
    } as unknown as SupabaseClient;
    return { admin, reads };
}

const run = { id: 'run', configured_host: 'example.com', processed_count: 200, seed_url: 'https://example.com/', completed_at: '2026-11-30T23:00:00.000Z' };
const connection = { site_url: 'sc-domain:example.com' };

function setup(tables: Record<string, Record<string, unknown>[]> = {}) {
    const { admin, reads } = fakeAdmin({ site_crawl_runs: [run], ...tables });
    const handler = createSiteSearchJoinHandler({ authorize, createAdmin: () => admin, now: () => new Date('2026-12-01T12:00:00Z') });
    return { handler, reads };
}

test('passes through authorization errors before constructing the admin client', async () => {
    const handler = createSiteSearchJoinHandler({
        authorize: async () => ({ ok: false, status: 404, error: 'Client not found' }),
        createAdmin: () => { throw new Error('Unexpected admin creation'); },
    });
    const response = await handler(request);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Client not found' });
});

test('returns the connection empty state without reading Search Console history', async () => {
    const { handler, reads } = setup();
    const response = await handler(request);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'not_connected');
    assert.ok(!reads.some(read => read.table.startsWith('gsc_history_')));
});

test('returns the no-data state when the connected property has no recent history', async () => {
    const { handler } = setup({ client_integrations: [connection] });
    const response = await handler(request);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'no_data');
});

test('joins page facts from scoped recent history to the retained completed crawl for a viewer', async () => {
    const { handler, reads } = setup({
        client_integrations: [connection],
        site_crawl_runs: [{ ...run, id: 'small-run', processed_count: 19, completed_at: '2026-12-01T01:00:00.000Z' }, run],
        gsc_history_days: [{ id: 'day-1', data_date: '2026-11-28' }],
        gsc_history_facts: [{ page: 'http://www.example.com/gone/', clicks: 12, impressions: 840 }],
        site_page_snapshots: [{ id: 'snapshot', requested_url: 'https://example.com/gone', status_code: 404, fetch_status: 'failed' }],
    });
    const response = await handler(request);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, 'ready');
    assert.equal(body.windowEnd, '2026-12-01');
    assert.equal(body.crawlDate, run.completed_at);
    assert.equal(body.broken.rows[0].clicks, 12);
    assert.equal(body.broken.rows[0].impressions, 840);
    for (const { table, filters } of reads) {
        if (table === 'gsc_history_facts') {
            assert.deepEqual(filters, { day_id: ['day-1'], grain: ['page'] });
        } else {
            assert.equal(filters.organization_id, 'org');
            assert.equal(filters.client_id, 'client');
        }
    }
    const days = reads.find(read => read.table === 'gsc_history_days')!.filters;
    assert.deepEqual([days.property, days.search_type, days.min_data_date, days.max_data_date],
        ['sc-domain:example.com', 'web', '2026-11-04', '2026-12-01']);
    assert.equal(reads.find(read => read.table === 'site_crawl_runs')!.filters.status, 'completed');
    assert.equal(reads.find(read => read.table === 'site_page_snapshots')!.filters.run_id, 'run');
});

test('returns the no-data state when recent history contains no page facts', async () => {
    const { handler, reads } = setup({
        client_integrations: [connection],
        gsc_history_days: [{ id: 'day-1', data_date: '2026-11-28' }],
    });
    assert.equal((await (await handler(request)).json()).status, 'no_data');
    assert.ok(!reads.some(read => read.table === 'site_page_snapshots'));
});

test('loads page facts beyond the first thousand rows', async () => {
    const filler = { page: 'https://outside.test/', clicks: 1, impressions: 100 };
    const { handler } = setup({
        client_integrations: [connection],
        gsc_history_days: [{ id: 'day-1', data_date: '2026-11-28' }],
        gsc_history_facts: [...Array.from({ length: 1000 }, () => filler), {
            page: 'https://example.com/gone', clicks: 5, impressions: 100,
        }],
        site_page_snapshots: [{ id: 'snapshot', requested_url: 'https://example.com/gone', status_code: 404, fetch_status: 'failed' }],
    });
    const body = await (await handler(request)).json();
    assert.equal(body.broken.rows[0].clicks, 5);
    assert.equal(body.notCrawled, 0);
});
