import assert from 'node:assert/strict';
import test from 'node:test';

import { getSiteInventory, rowToSiteCrawlRun, rowsToSitePageObservations } from './site-inventory.ts';

test('maps snake-case crawl runs without inventing optional timestamps', () => {
    assert.deepEqual(rowToSiteCrawlRun({
        id: 'run', organization_id: 'org', client_id: 'client', seed_url: 'https://example.com/', configured_host: 'example.com',
        url_limit: 200, status: 'completed', discovered_count: 2, processed_count: 2, failed_count: 0, blocked_count: 0,
        cap_reached: false, asset_exclusion_cap_reached: true, stop_reason: null, error_summary: null, started_at: 'start', completed_at: 'end', created_at: 'created', updated_at: 'updated',
    }, 7), {
        id: 'run', organizationId: 'org', clientId: 'client', seedUrl: 'https://example.com/', configuredHost: 'example.com',
        urlLimit: 200, status: 'completed', discoveredCount: 2, processedCount: 2, failedCount: 0, blockedCount: 0, excludedAssetCount: 7,
        capReached: false, assetExclusionCapReached: true, startedAt: 'start', completedAt: 'end', createdAt: 'created', updatedAt: 'updated',
    });
});

test('joins aliases and computes inbound links from observed destinations', () => {
    const rows = rowsToSitePageObservations({
        seedUrl: 'https://example.com/',
        snapshots: [{
            id: 'snapshot', site_page_id: 'page', site_page_url_id: 'url', requested_url: 'https://example.com/', final_url: 'https://example.com/', observed_at: 'now',
            fetch_status: 'success', status_code: 200, content_type: 'text/html', response_bytes: 100, redirect_hops: [], robots_allowed: true,
            robots_directives: [], canonical_url: null, canonical_issue: 'none', title: 'Home', meta_description: null, h1s: ['Hi'], word_count: 20,
            outbound_internal_links: 1, limitation_flags: [],
        }],
        urls: [{ id: 'url', normalized_url: 'https://example.com/', discovery_sources: ['seed'] }],
        links: [{ destination_normalized_url: 'https://example.com/' }],
    });
    assert.equal(rows[0].inboundInternalLinks, 1);
    assert.equal(rows[0].isHomepage, true);
    assert.deepEqual(rows[0].discoverySources, ['seed']);
});

function inventoryAdmin(runs: { id: string; status: string }[]) {
    return {
        from(table: string) {
            const filters = new Map<string, string>();
            let maxRows = runs.length;
            let runIds: string[] = [];
            return {
                select() { return this; },
                eq(column: string, value: string) { filters.set(column, value); return this; },
                in(column: string, values: string[]) {
                    if (column === 'run_id') runIds = values;
                    return this;
                },
                order() { return this; },
                range() { return this; },
                limit(count: number) { maxRows = count; return this; },
                then(resolve: (result: { data: unknown[]; error: null }) => void) {
                    const runId = filters.get('run_id');
                    const status = filters.get('status');
                    const data = table === 'site_crawl_runs' ? runs.filter(run => !status || run.status === status).slice(0, maxRows)
                        : table === 'site_page_snapshots' && runId
                            ? [{ id: runId + '-snapshot', requested_url: 'https://example.com/', fetch_status: 'success' }]
                            : table === 'site_crawl_targets' && runIds.includes('earlier') ? [{ run_id: 'earlier' }] : [];
                    resolve({ data, error: null });
                },
            };
        },
    } as unknown as Parameters<typeof getSiteInventory>[0];
}

test('inventory returns pages from the active crawl on a first crawl and keeps the last finished crawl during a re-crawl', async () => {
    for (const hasCompletedRun of [false, true]) {
        const run = { id: 'active', status: 'running', seed_url: 'https://example.com/' };
        const runs = hasCompletedRun ? [run, { ...run, id: 'completed', status: 'completed' }] : [run];
        const inventory = await getSiteInventory(inventoryAdmin(runs), 'org', 'client');
        assert.equal(inventory.latestCompletedRun?.id, hasCompletedRun ? 'completed' : undefined);
        assert.deepEqual(inventory.pages.map(page => page.snapshotId), [hasCompletedRun ? 'completed-snapshot' : 'active-snapshot']);
        assert.equal(inventory.activeRun?.id, 'active');
        assert.equal(inventory.smallerCrawlKept, undefined);
    }
});

test('inventory keeps the 200-page crawl and includes its excluded assets outside recent history', async () => {
    const earlier = { id: 'earlier', status: 'completed', seed_url: 'https://example.com/', configured_host: 'example.com', processed_count: 200 };
    const newest = { ...earlier, id: 'newest', processed_count: 19 };
    const failed = Array.from({ length: 9 }, (_, index) => ({ ...earlier, id: 'failed-' + index, status: 'failed' }));
    const inventory = await getSiteInventory(inventoryAdmin([newest, ...failed, earlier]), 'org', 'client');

    assert.ok(inventory.previousRuns.every(run => run.id !== earlier.id));
    assert.equal(inventory.latestCompletedRun?.id, earlier.id);
    assert.equal(inventory.latestCompletedRun?.excludedAssetCount, 1);
    assert.deepEqual(inventory.pages.map(page => page.snapshotId), ['earlier-snapshot']);
    assert.deepEqual(inventory.smallerCrawlKept, { foundPages: 19, keptPages: 200 });
});

test('maps nullable extraction evidence and caps known broken links without counting unknown destinations', () => {
    const home = 'https://example.com/';
    const gone = home + 'gone';
    const pages = rowsToSitePageObservations({
        seedUrl: home,
        snapshots: [
            { id: 'home', requested_url: home, meta_description_length: 0, h2s: [], h3s: ['Sub'], x_robots_directives: [], image_count: 0, images_missing_alt: 0, outbound_internal_links: 53 },
            { id: 'old', requested_url: home + 'old', meta_description_length: null, image_count: null },
            { id: 'gone', requested_url: gone, fetch_status: 'failed', status_code: 404 },
            { id: 'failed', site_page_id: 'failed-page', requested_url: home + 'failed', fetch_status: 'failed' },
        ],
        urls: [],
        links: [
            ...Array.from({ length: 51 }, (_, index) => ({ source_snapshot_id: 'home', destination_normalized_url: gone, anchor_text: 'Link ' + index, occurrence_count: 1 })),
            { source_snapshot_id: 'home', destination_normalized_url: home + 'alias', destination_page_id: 'failed-page', occurrence_count: 1 },
            { source_snapshot_id: 'home', destination_normalized_url: home + 'unknown', occurrence_count: 1 },
        ],
    });
    assert.equal(pages[0].metaDescriptionLength, 0);
    assert.equal(pages[0].imageCount, 0);
    assert.equal(pages[0].imagesMissingAlt, 0);
    assert.deepEqual(pages[0].h2s, []);
    assert.deepEqual(pages[0].h3s, ['Sub']);
    assert.deepEqual(pages[0].xRobotsDirectives, []);
    assert.equal(pages[0].brokenInternalLinkCount, 52);
    assert.equal(pages[0].brokenInternalLinks?.length, 50);
    assert.deepEqual(pages[0].brokenInternalLinks?.[0], { destinationUrl: gone, statusCode: 404, anchorText: 'Link 0' });
    assert.equal(pages[0].internalLinkCheckComplete, false);
    assert.equal(pages[1].metaDescriptionLength, undefined);
    assert.equal(pages[1].imageCount, undefined);
    assert.equal(pages[1].brokenInternalLinks, undefined);
});
