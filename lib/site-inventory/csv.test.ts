import assert from 'node:assert/strict';
import test from 'node:test';

import type { SitePageObservation } from '../types';
import { buildCsv, buildReportCsv, csvCell, type CsvReportId } from './csv';

test('CSV escapes punctuation and preserves Unicode, arrays, numeric values and empty cells', () => {
    assert.equal(csvCell('café'), 'café');
    assert.equal(csvCell('café, "tea"'), '"café, ""tea"""');
    assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
    assert.equal(csvCell('line\rbreak'), '"line\rbreak"');
    assert.equal(csvCell(['One', 'Two, three']), '"One | Two, three"');
    assert.equal(csvCell(-1), '-1');
    assert.equal(csvCell(null), '');
    assert.equal(csvCell(undefined), '');
    assert.equal(csvCell('Not checked'), 'Not checked');
    assert.equal(buildCsv(['A', 'B'], [['café', null]]), '\uFEFFA,B\r\ncafé,\r\n');
});

test('CSV guards formula starts before escaping, including in arrays and after whitespace', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r']) {
        for (const prefix of ['', ' ', '\u00a0 ']) {
            const plain = prefix + start + 'value';
            const guarded = "'" + plain;
            assert.equal(csvCell(plain), start === '\r' ? `"${guarded}"` : guarded);
            assert.equal(csvCell(plain + ',"text"'), `"${guarded},""text"""`);
        }
    }
    assert.equal(csvCell(['=value', 'next']), "'=value | next");
    assert.equal(csvCell('x=y'), 'x=y');
});

const url = 'https://example.test/';
const legacyUrl = url + 'old';
const observed: SitePageObservation = {
    snapshotId: 'snapshot', pageId: 'page', pageUrlId: 'url', requestedUrl: url, finalUrl: url, normalizedUrl: url,
    isHomepage: true, discoverySources: [], observedAt: '2026-11-30', fetchStatus: 'success', statusCode: 200,
    contentType: 'text/html', redirectHops: [], robotsDirectives: [], canonicalUrl: url, canonicalIssue: 'none',
    title: 'Home', metaDescription: 'Welcome', h1s: ['Home'], inboundInternalLinks: 0, outboundInternalLinks: 3,
    limitationFlags: [],
};
const full: SitePageObservation = {
    ...observed, h2s: ['One', 'Two'], h3s: ['Three'], imageCount: 2, imagesMissingAlt: 0,
    xRobotsDirectives: [], metaDescriptionLength: 7,
};
const legacy: SitePageObservation = {
    ...observed, snapshotId: 'old-snapshot', pageId: 'old-page', normalizedUrl: legacyUrl, requestedUrl: legacyUrl,
    finalUrl: legacyUrl, canonicalUrl: url, title: 'Old', metaDescription: undefined, h1s: ['Old'],
    redirectHops: [url + 'hop'],
};

const reports: Array<[Exclude<CsvReportId, 'internal-links'>, string[]]> = [
    ['titles', ['URL,Status code,Title,Title length,Duplicate title', `${url},200,Home,4,No`, `${legacyUrl},200,Old,3,Not checked`]],
    ['meta-descriptions', ['URL,Description,Length,Missing', `${url},Welcome,7,No`, `${legacyUrl},Not checked,Not checked,Not checked`]],
    ['headings', ['URL,H1s,H2s,H3s,H1 count', `${url},Home,One | Two,Three,1`, `${legacyUrl},Old,Not checked,Not checked,1`]],
    ['canonicals', ['URL,Canonical URL,Canonical status', `${url},${url},Matches this page`, `${legacyUrl},${url},Points elsewhere`]],
    ['status-codes', ['URL,Requested URL,Final URL,Status code,Fetch result,Redirect hops,Content type',
        `${url},${url},${url},200,Success,,text/html`, `${legacyUrl},${legacyUrl},${legacyUrl},200,Success,${url}hop,text/html`]],
    ['images', ['URL,Images found,Images missing alt text', `${url},2,0`, `${legacyUrl},Not checked,Not checked`]],
];

for (const [report, lines] of reports) {
    test(`${report} exports current and legacy observations`, () => {
        assert.equal(buildReportCsv(report, [full, legacy]), '\uFEFF' + lines.join('\r\n') + '\r\n');
    });
}

test('reports distinguish missing evidence from an observed zero and use the issue panel duplicate check', () => {
    const other = { ...full, snapshotId: 'other', normalizedUrl: legacyUrl, canonicalUrl: undefined, canonicalIssue: 'missing' as const };
    assert.match(buildReportCsv('titles', [full, other]), /200,Home,4,Yes\r\n/);
    assert.match(buildReportCsv('meta-descriptions', [{ ...full, metaDescription: undefined, metaDescriptionLength: 0 }]), /,Not checked,0,Yes\r\n/);
    assert.match(buildReportCsv('canonicals', [other]), /,Not checked,Missing\r\n/);
    assert.match(buildReportCsv('headings', [{ ...full, fetchStatus: 'blocked', h1s: [], h2s: undefined, h3s: undefined }]), /,Not checked,Not checked,Not checked,Not checked\r\n/);
});

test('internal-links exports known status, uncrawled destinations, and the cutoff notice', () => {
    const link = {
        source_snapshot_id: full.snapshotId, destination_page_id: legacy.pageId, destination_raw_url: legacyUrl,
        destination_normalized_url: legacyUrl, anchor_text: '=old', nofollow: false, occurrence_count: 2,
    };
    const csv = buildReportCsv('internal-links', [full, legacy], [
        link,
        { ...link, source_snapshot_id: legacy.snapshotId, destination_page_id: null, destination_raw_url: url + 'unknown',
            destination_normalized_url: url + 'unknown', anchor_text: '', nofollow: true, occurrence_count: 1 },
    ], true);
    assert.equal(csv, [
        '\uFEFFSource URL,Destination URL,Anchor text,Link relationship,Times linked,Destination status code',
        `${url},${legacyUrl},'=old,Followed,2,200`,
        `${legacyUrl},${url}unknown,,Nofollow,1,Not crawled`,
        '"Export cut off at 50,000 links",,,,,',
        '',
    ].join('\r\n'));
});
