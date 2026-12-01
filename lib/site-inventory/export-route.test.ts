import assert from 'node:assert/strict';
import test from 'node:test';

import { createSiteInventoryExportHandler } from './export-route';
import { calculateCrawlHealth } from './health';
import type { SiteInventoryPayload } from '../types';

type Dependencies = Parameters<typeof createSiteInventoryExportHandler>[0];
const health = calculateCrawlHealth({ status: 'completed', capped: false, observations: [] });
const run: NonNullable<SiteInventoryPayload['latestCompletedRun']> = {
    id: 'run', organizationId: 'org', clientId: 'authorized-client', seedUrl: 'https://example.test/',
    configuredHost: 'EXAMPLE.test\r\n"', urlLimit: 10, status: 'completed', discoveredCount: 0, processedCount: 0,
    failedCount: 0, blockedCount: 0, excludedAssetCount: 0, capReached: false, assetExclusionCapReached: false,
    createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', completedAt: '2026-11-30T23:55:00Z',
};

function setup(overrides: Partial<Dependencies> = {}) {
    const calls: unknown[][] = [];
    const admin = {} as ReturnType<Dependencies['createAdmin']>;
    const GET = createSiteInventoryExportHandler({
        async authorize(clientId) {
            calls.push(['authorize', clientId]);
            return { ok: true, clientId: run.clientId, organizationId: run.organizationId, userId: 'user', actorName: 'Viewer', role: 'viewer' };
        },
        createAdmin() { calls.push(['admin']); return admin; },
        async getInventory(...args) {
            calls.push(['inventory', ...args]);
            return { latestCompletedRun: run, previousRuns: [run], pages: [], health };
        },
        async getLinks(...args) { calls.push(['links', ...args]); return { links: [], capped: true }; },
        ...overrides,
    });
    return {
        calls, admin,
        request: (report = 'titles') => GET(new Request(`https://app.test/api/site-inventory/export?clientId=requested-client&report=${report}`)),
    };
}

test('passes through authorization failures before creating an admin client', async () => {
    for (const status of [401, 403] as const) {
        const { request, calls } = setup({ authorize: async () => ({ ok: false, status, error: 'Access denied' }) });
        const response = await request();
        assert.equal(response.status, status);
        assert.deepEqual(await response.json(), { error: 'Access denied' });
        assert.deepEqual(calls, []);
    }
});

test('rejects unknown reports before creating an admin client', async () => {
    const { request, calls } = setup();
    const response = await request('toString');
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Invalid report' });
    assert.deepEqual(calls, [['authorize', 'requested-client']]);
});

test('returns 404 when no crawl has completed', async () => {
    const { request } = setup({ getInventory: async () => ({ previousRuns: [], pages: [], health }) });
    const response = await request();
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Run a crawl first' });
});

test('returns a scoped CSV download to an organization viewer', async () => {
    const { request, admin, calls } = setup();
    const response = await request();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'text/csv; charset=utf-8');
    assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="example.test-titles-2026-11-30.csv"');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(Buffer.from(await response.arrayBuffer()).toString('utf8'), '\uFEFFURL,Status code,Title,Title length,Duplicate title\r\n');
    assert.deepEqual(calls, [['authorize', 'requested-client'], ['admin'], ['inventory', admin, 'org', 'authorized-client', { forExport: true }]]);
});

test('reads exported links for the authorized client and completed run', async () => {
    const { request, admin, calls } = setup();
    const response = await request('internal-links');
    assert.equal(response.status, 200);
    assert.deepEqual(calls.at(-1), ['links', admin, 'org', 'authorized-client', 'run']);
    assert.match(await response.text(), /"Export cut off at 50,000 links",,,,,\r\n$/);
});

test('link loader scopes every batch and detects truncation without reading beyond the cap', async () => {
    const { getSiteInventoryExportLinks } = await import('../supabase/site-inventory');
    const link = {
        source_snapshot_id: 'source', destination_page_id: null, destination_raw_url: 'https://example.test/',
        destination_normalized_url: 'https://example.test/', anchor_text: '', occurrence_count: 1, nofollow: false,
    };
    for (const total of [1001, 50_000, 50_001]) {
        const ranges: Array<[number, number]> = [];
        const admin = {
            from(table: string) {
                assert.equal(table, 'site_link_observations');
                return {
                    select(_columns: string, options?: { count: string }) {
                        const filters: Array<[string, string]> = [];
                        const query = {
                            eq(column: string, value: string) { filters.push([column, value]); return query; },
                            order(column: string) { assert.equal(column, 'id'); return query; },
                            async range(start: number, end: number) {
                                assert.deepEqual(filters, [['organization_id', 'org'], ['client_id', 'client'], ['run_id', 'run']]);
                                assert.equal(end - start + 1, 1000);
                                assert.ok(end < 50_000);
                                ranges.push([start, end]);
                                return {
                                    data: Array.from({ length: Math.min(end + 1, total) - start }, () => link),
                                    error: null,
                                    count: options?.count === 'exact' ? total : null,
                                };
                            },
                        };
                        return query;
                    },
                };
            },
        } as unknown as Parameters<typeof getSiteInventoryExportLinks>[0];
        const { links, capped } = await getSiteInventoryExportLinks(admin, 'org', 'client', 'run');
        assert.equal(links.length, Math.min(total, 50_000));
        assert.equal(capped, total > 50_000);
        assert.deepEqual(ranges, Array.from({ length: Math.min(Math.ceil(total / 1000), 50) }, (_, i) => [i * 1000, i * 1000 + 999]));
    }
});
