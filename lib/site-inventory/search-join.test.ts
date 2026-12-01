import assert from 'node:assert/strict';
import test from 'node:test';

import type { SitePageObservation } from '../types';
import { joinSiteSearchTraffic, searchJoinMessage } from './search-join';
import { configuredSiteScope } from './url';

const scope = configuredSiteScope('example.com');
const fact = (path: string, clicks = 1, impressions = 100) => ({
    page: path.startsWith('/') ? `https://example.com${path}` : path, clicks, impressions,
});
function page(path: string, extra: Partial<SitePageObservation> = {}): SitePageObservation {
    const url = fact(path).page;
    return {
        snapshotId: path, pageId: path, pageUrlId: path, requestedUrl: url, normalizedUrl: url,
        isHomepage: false, discoverySources: [], observedAt: '2026-12-01T00:00:00Z',
        fetchStatus: 'success', statusCode: 200, contentType: 'text/html', redirectHops: [],
        robotsDirectives: [], xRobotsDirectives: [], canonicalUrl: url, title: 'Title',
        metaDescriptionLength: 100, h1s: ['Heading'], internalLinkCheckComplete: true,
        inboundInternalLinks: 0, outboundInternalLinks: 0, limitationFlags: [], ...extra,
    };
}

test('joins scoped variants and keeps query strings and exact crawl observations distinct', () => {
    const results = joinSiteSearchTraffic(scope, [
        page('/offer?a=1', { statusCode: 404 }),
        page('/offer?a=2', { h1s: [] }),
        page('/same', { statusCode: 500 }),
        page('http://www.example.com/same/', { statusCode: 200 }),
        page('/no-gsc', { statusCode: 500 }),
    ], [
        fact('http://WWW.example.com/offer/?a=1#anchor', 5),
        fact('/offer?a=1', 3),
        fact('/offer?a=2', 2),
        fact('/offer?a=3'),
        fact('/uncrawled'),
        fact('http://www.example.com/uncrawled/'),
        fact('https://other.test/offer?a=1'),
        fact('http://www.example.com/same/', 9),
    ]);
    assert.deepEqual(results.technical.rows.map(row => row.clicks), [8, 2]);
    assert.deepEqual(results.broken.rows.map(row => row.url), [fact('/offer?a=1').page]);
    assert.equal(results.notCrawled, 2);
});

test('finds observed technical issues and includes impression-only broken pages', () => {
    const results = joinSiteSearchTraffic(scope, [
        page('/many', {
            canonicalUrl: fact('/preferred').page, redirectHops: ['/one', '/two'],
            xRobotsDirectives: ['googlebot: noindex'], title: undefined, h1s: [], brokenInternalLinkCount: 2,
        }),
        page('/missing', { canonicalUrl: undefined }),
        page('/gone', { statusCode: 404 }),
        page('/failed', { fetchStatus: 'failed', statusCode: undefined }),
        page('/redirect', { statusCode: 302 }),
        page('/robot', { robotsDirectives: ['noindex'], xRobotsDirectives: undefined }),
    ], [fact('/many', 9), fact('/missing'), fact('/gone', 0), fact('/failed', 0), fact('/redirect'), fact('/robot')]);
    assert.equal(results.technical.rows[0].problems.length, 6);
    assert.deepEqual(results.technical.rows.map(row => row.url), ['/many', '/missing', '/redirect', '/robot'].map(path => fact(path).page));
    assert.equal(results.broken.rows.length, 2);
});

test('ranks crawled Search Console pages before applying the metadata threshold and evidence checks', () => {
    const pages = Array.from({ length: 15 }, (_, i) => page(`/page-${i}`, { metaDescriptionLength: 0 }));
    pages[0] = page('/page-0', { title: undefined });
    pages[1] = page('/page-1', { metaDescriptionLength: undefined, title: undefined });
    const facts = pages.map((_, i) => fact(`/page-${i}`, 0, [300, 200, 100, 99][Math.min(i, 3)]));
    const results = joinSiteSearchTraffic(scope, pages, [...facts, fact('/uncrawled', 1, 1000)]);
    assert.deepEqual(results.metadata.rows.map(row => row.impressions), [300, 100]);
    assert.equal(results.notChecked, 1);
    const belowMinimum = joinSiteSearchTraffic(scope, [pages[2]], [fact('/page-2', 1, 99)]);
    assert.equal(belowMinimum.metadata.rows.length, 0);
});

test('caps each list and orders by clicks then impressions', () => {
    const pages = Array.from({ length: 150 }, (_, i) => page(`/${i}`, { title: undefined }));
    const facts = pages.map((_, i) => fact(`/${i}`, 1, 200 + i));
    facts[149].clicks = 2;
    let result = joinSiteSearchTraffic(scope, pages, facts);
    assert.equal(result.technical.more, 125);
    assert.equal(result.metadata.more, 5);
    assert.equal(result.metadata.rows.length, 25);
    assert.deepEqual(result.metadata.rows.slice(0, 2).map(row => row.impressions), [349, 348]);
    facts[148].clicks = 3;
    result = joinSiteSearchTraffic(scope, pages.map(p => ({ ...p, statusCode: 500 })), facts);
    assert.equal(result.broken.rows.length, 25);
    assert.equal(result.broken.more, 125);
    assert.deepEqual(result.broken.rows.slice(0, 3).map(row => row.impressions), [348, 349, 347]);
});

test('gives distinct empty states and avoids declaring unchecked legacy pages clear', () => {
    assert.match(searchJoinMessage({ status: 'not_connected' })!, /Connect Search Console/);
    assert.match(searchJoinMessage({ status: 'no_data' })!, /no traffic data/);
    const clear = joinSiteSearchTraffic(scope, [page('/clear')], [fact('/clear')]);
    assert.equal(searchJoinMessage({ status: 'ready', ...clear }), 'No pages with search traffic have problems in this crawl.');
    const legacy = joinSiteSearchTraffic(scope, [page('/legacy', { metaDescriptionLength: undefined, title: undefined, h1s: [], xRobotsDirectives: undefined })], [fact('/legacy')]);
    assert.equal(legacy.notChecked, 1);
    assert.equal(legacy.technical.rows.length, 0);
    assert.equal(searchJoinMessage({ status: 'ready', ...legacy }), undefined);
});
