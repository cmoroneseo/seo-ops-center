import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSemrushReport, shortPath, summarizeKeywords } from './position-tracking-semrush-summary';
import type { SemrushPositionLocation, SemrushPositionRow } from './position-tracking-semrush';

function row(letter: string, position: number | null, movement: number | null): SemrushPositionRow {
    return { keyword: `fake keyword ${letter}`, position, movement, priorPosition: position != null && movement != null ? position + movement : null, url: null };
}

test('summaries count rank and movement independently with not-ranking keywords counted as 100 in the mean', () => {
    assert.deepEqual(summarizeKeywords([row('a', 3, 1), row('b', 10, -1), row('c', 12, 0), row('d', null, null), row('e', 2, null)]), {
        keywords: 5, improved: 1, declined: 1, unchanged: 1, notRanked: 1, averagePosition: 25.4, top3: 2, top10: 3,
    });
    assert.equal(summarizeKeywords([row('a', null, null)]).averagePosition, 100);
    assert.equal(summarizeKeywords([]).averagePosition, null);
});

test('average position matches Semrush for the Corona example: nine ranked summing to 143 plus one not ranking', () => {
    const ranked = [5, 8, 12, 14, 15, 17, 20, 22, 30].map((position, index) => row(String(index), position, null));
    assert.equal(ranked.reduce((sum, { position }) => sum + (position ?? 0), 0), 143);
    assert.equal(summarizeKeywords([...ranked, row('none', null, null)]).averagePosition, 24.3);
    assert.equal(summarizeKeywords([row('a', 5, null), row('b', null, null), row('c', null, null)]).averagePosition, 68.33);
});

test('builds a UTC-dated report across four fake locations and sorts a copy of each section', () => {
    const groups = [
        [row('z', null, null), row('b', 3, 1), row('a', 3, 0), row('c', 2, null)],
        [row('d', 10, -1)],
        [row('e', 12, 1)],
        [row('f', null, null)],
    ];
    const locations: SemrushPositionLocation[] = ['corona', 'riverside', 'san bernardino', 'orange county'].map((city, index) => ({
        campaign: {
            id: `fake-${index}`, title: 'Fake campaign', location: `${city}, california`, device: 'MOBILE',
            engine: 'GOOGLE', language: 'en', trackedTarget: 'example.test', businessName: null,
        },
        rows: groups[index], total: groups[index].length, truncated: false,
    }));
    const report = buildSemrushReport({
        clientName: 'Fake Client & Co.', site: 'example.test', priorDate: '2026-11-01', currentDate: '2026-11-28', locations,
    });
    assert.equal(report.clientName, 'Fake Client & Co.');
    assert.ok(report.title);
    assert.equal(report.site, 'example.test');
    assert.equal(report.rangeLabel, 'Nov 1, 2026 – Nov 28, 2026');
    assert.equal(report.fileName, 'fake-client-co-rankings-2026-11-28');
    assert.deepEqual(report.overall, {
        keywords: 7, improved: 2, declined: 1, unchanged: 1, notRanked: 2, averagePosition: 32.86, top3: 3, top10: 4,
    });
    assert.deepEqual(report.sections.map(section => section.label),
        ['Corona', 'Riverside', 'San Bernardino', 'Orange County'].map(city => `${city}, California · Mobile · Google`));
    assert.deepEqual(report.sections[0].rows.map(keyword => keyword.keyword), ['c', 'a', 'b', 'z'].map(letter => `fake keyword ${letter}`));
    assert.equal(report.sections[0].summary.keywords, 4);
    assert.equal(locations[0].rows[0].keyword, 'fake keyword z');
});

test('shortPath retains the path and query and drops the fragment', () => {
    assert.equal(shortPath('https://example.test/services/ac-repair?source=fake#top'), '/services/ac-repair?source=fake');
    assert.equal(shortPath('https://example.test'), '/');
    assert.equal(shortPath('invalid'), null);
    assert.equal(shortPath(null), null);
});
