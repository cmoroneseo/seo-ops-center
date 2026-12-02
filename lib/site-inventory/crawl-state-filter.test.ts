import assert from 'node:assert/strict';
import test from 'node:test';

import { fetchProblemReason, matchesCrawlStateFilter } from './crawl-state-filter.ts';
import { calculateCrawlHealth, type CrawlHealthObservation } from './health.ts';

const fetchStatuses = ['success', 'failed', 'blocked', 'unsupported', 'oversized', 'js_unresolved'] as const;

test('Failed includes failed and oversized observations', () => {
    assert.deepEqual(fetchStatuses.filter(status => matchesCrawlStateFilter(status, 'failed')), ['failed', 'oversized']);
});

test('Failed matches the fetch statuses that reduce fetch reliability', () => {
    const observations: CrawlHealthObservation[] = fetchStatuses.map(fetchStatus => ({
        pageId: fetchStatus,
        url: `https://example.com/${fetchStatus}`,
        isHomepage: false,
        sources: ['sitemap'],
        fetchStatus,
        redirectCount: 0,
        inboundInternalLinks: 1,
    }));
    const health = calculateCrawlHealth({ status: 'completed', capped: false, observations });
    const reliability = health.categories.find(category => category.key === 'fetch_reliability');

    assert.deepEqual(
        reliability?.deductions.map(deduction => deduction.pageId).sort(),
        fetchStatuses.filter(status => matchesCrawlStateFilter(status, 'failed')).sort(),
    );
});

test('oversized matches only oversized observations', () => {
    assert.deepEqual(fetchStatuses.filter(status => matchesCrawlStateFilter(status, 'oversized')), ['oversized']);
});

test('all matches every fetch status', () => {
    assert.deepEqual(fetchStatuses.filter(status => matchesCrawlStateFilter(status, 'all')), [...fetchStatuses]);
});

test('fetch problem reasons explain failed, oversized, and blocked observations', () => {
    assert.deepEqual(fetchStatuses.map(fetchProblemReason), [
        undefined,
        'The crawler could not get a usable response from this page.',
        "The site's robots.txt asked crawlers not to fetch this page.",
        undefined,
        'The page was too large for the crawler to read.',
        undefined,
    ]);
});
