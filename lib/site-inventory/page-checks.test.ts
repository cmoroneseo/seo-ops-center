import assert from 'node:assert/strict';
import test from 'node:test';

import type { SitePageObservation } from '../types';
import { checkSitePages, redirectPath } from './page-checks.ts';

function page(id: string, overrides: Partial<SitePageObservation> = {}): SitePageObservation {
    const url = 'https://example.com/' + id;
    return {
        snapshotId: id, pageId: id, pageUrlId: id, requestedUrl: url, normalizedUrl: url, finalUrl: url,
        isHomepage: false, discoverySources: [], observedAt: 'now', fetchStatus: 'success',
        statusCode: 200, contentType: 'text/html', redirectHops: [], robotsDirectives: [],
        title: id, h1s: ['Heading'], metaDescriptionLength: 100, xRobotsDirectives: [], imagesMissingAlt: 0,
        inboundInternalLinks: 0, outboundInternalLinks: 0, limitationFlags: [],
        brokenInternalLinks: [], brokenInternalLinkCount: 0, internalLinkCheckComplete: true,
        ...overrides,
    };
}

test('finds missing titles, H1s, descriptions, and alt text, and reports page counts', () => {
    const { byPage, summary } = checkSitePages([
        page('a', { title: ' ', h1s: [], metaDescriptionLength: 0, imagesMissingAlt: 2 }),
        page('b', { h1s: ['One', 'Two'], metaDescriptionLength: 69 }),
        page('c', { metaDescriptionLength: 161 }),
        page('d', { metaDescriptionLength: 70 }),
        page('e', { metaDescriptionLength: 160 }),
    ]);
    const found = (id: string) => byPage.get(id)?.filter(check => check.status === 'issue').map(check => check.id);
    assert.deepEqual(found('a'), ['missing_title', 'missing_h1', 'missing_description', 'missing_alt']);
    assert.deepEqual(found('b'), ['multiple_h1', 'description_length']);
    assert.deepEqual(found('c'), ['description_length']);
    assert.deepEqual(found('d'), []);
    assert.deepEqual(found('e'), []);
    assert.equal(summary.find(check => check.id === 'description_length')?.severity, 'review');
    assert.equal(summary.find(check => check.id === 'description_length')?.affectedPages.length, 2);
});

test('normalizes duplicate titles across indexable URLs and identifies sources of noindex', () => {
    const { byPage } = checkSitePages([
        page('a', { title: ' A   SHARED title ' }),
        page('b', { title: 'a shared title' }),
        page('blocked', { title: 'a shared title', robotsDirectives: ['noindex'], xRobotsDirectives: ['googlebot: noindex'] }),
        page('canonicalized', { title: 'a shared title', canonicalUrl: 'https://example.com/a' }),
    ]);
    const find = (pageId: string, checkId: string) => byPage.get(pageId)?.find(check => check.id === checkId);
    assert.deepEqual(find('a', 'duplicate_title')?.details, ['https://example.com/b']);
    assert.equal(find('canonicalized', 'duplicate_title')?.status, 'not_checked');
    assert.deepEqual(find('blocked', 'noindex')?.details, ['Meta robots', 'X-Robots-Tag (googlebot)']);
});

test('uses observed broken links, leaves unknown destinations unchecked, and detects redirect chains', () => {
    const broken = page('a', { brokenInternalLinkCount: 1, internalLinkCheckComplete: false });
    const unknown = page('b', { internalLinkCheckComplete: false });
    const single = page('c', { redirectHops: ['https://example.com/final'], finalUrl: 'https://example.com/final' });
    const chain = page('d', { redirectHops: ['https://example.com/step', 'https://example.com/final'], finalUrl: 'https://example.com/final' });
    const { byPage, summary } = checkSitePages([broken, unknown, single, chain]);
    const status = (pageId: string, checkId: string) => byPage.get(pageId)?.find(check => check.id === checkId)?.status;
    assert.equal(status('a', 'broken_links'), 'issue');
    assert.equal(status('b', 'broken_links'), 'not_checked');
    assert.equal(status('c', 'redirect_chain'), 'pass');
    assert.equal(status('d', 'redirect_chain'), 'issue');
    assert.deepEqual(redirectPath(chain), [chain.requestedUrl, ...chain.redirectHops]);
    assert.equal(summary.find(check => check.id === 'broken_links')?.affectedPages.length, 1);
});

test('reports missing extraction evidence and non-HTML or unsuccessful observations as unchecked', () => {
    const { byPage, summary } = checkSitePages([
        page('old', { metaDescriptionLength: undefined, xRobotsDirectives: undefined }),
        page('pdf', { contentType: 'application/pdf' }),
        page('failed', { fetchStatus: 'failed', statusCode: 404 }),
    ]);
    for (const results of byPage.values()) {
        assert.ok(results.filter(check => check.id !== 'redirect_chain').every(check => check.status === 'not_checked'));
    }
    assert.equal(summary.find(check => check.id === 'missing_title')?.status, 'not_checked');
    assert.equal(checkSitePages([page('clean')]).summary.find(check => check.id === 'missing_title')?.status, 'pass');
});
