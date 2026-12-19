import assert from 'node:assert/strict';
import test from 'node:test';

import { beforeAfterWindows } from './tracked-pages';
import { buildTrackedQueries } from './tracked-pages-queries';

const windows = beforeAfterWindows('2026-10-15', 14)!;
const fact = { date: '2026-10-15', query: 'heat pump', clicks: 2, impressions: 10, position: 8 };

test('optimization includes day zero in post, weights positions and calculates CTR from totals', () => {
    const result = buildTrackedQueries('optimization', windows, [
        { ...fact, date: '2026-09-30', clicks: 99 },
        { ...fact, date: '2026-10-01', clicks: 1, position: 12 },
        { ...fact, date: '2026-10-14', clicks: 1, position: 10 },
        fact,
        { ...fact, date: '2026-10-28', query: ' Heat  Pump ', clicks: 8, impressions: 30, position: 4 },
        { ...fact, date: '2026-10-29', clicks: 99 },
    ]);
    assert.deepEqual(result.queries, [{
        query: 'heat pump',
        pre: { clicks: 2, impressions: 20, ctr: 0.1, position: 11 },
        post: { clicks: 10, impressions: 40, ctr: 0.25, position: 5 },
        delta: { clicks: 8, impressions: 20, ctr: 0.15, position: 6 },
    }]);
});

test('launch ranks only active queries, with prior comparisons when measured and no invented zeros', () => {
    const facts = [
        { ...fact, date: '2026-10-14', position: 5 },
        { ...fact, date: '2026-10-14', query: 'old' },
        fact,
        { ...fact, query: 'new', impressions: 40 },
    ];
    const { queries } = buildTrackedQueries('launch', windows, facts);
    assert.deepEqual(queries.map(row => row.query), ['new', 'heat pump']);
    assert.equal(queries[0].pre, null);
    assert.deepEqual(queries[0].delta, { clicks: null, impressions: null, ctr: null, position: null });
    assert.equal(queries[1].delta.position, -3);
    assert.equal(queries[1].delta.clicks, 0);
    const old = buildTrackedQueries('optimization', windows, facts).queries.find(row => row.query === 'old');
    assert.equal(old?.post, null);
    assert.equal(old?.delta.position, null);
});

test('top 20 sort by clicks then impressions, while coverage totals include every query', () => {
    const result = buildTrackedQueries('launch', windows, [
        ...Array.from({ length: 21 }, (_, index) => ({ ...fact, query: 'q' + index, impressions: 100 + index })),
        { ...fact, clicks: 3 },
    ]);
    assert.equal(result.queries.length, 20);
    assert.deepEqual(result.queries.slice(0, 3).map(row => row.query), ['heat pump', 'q20', 'q19']);
    assert.deepEqual(result.totals.post, { clicks: 45, impressions: 2320 });
    assert.deepEqual(buildTrackedQueries('launch', windows, []).queries, []);
});

test('before-only queries rank by their measured clicks and impressions when the edit is new', () => {
    const prior = { ...fact, date: '2026-10-14' };
    const { queries } = buildTrackedQueries('optimization', windows, [
        { ...prior, query: 'a' },
        { ...prior, query: 'b', impressions: 30 },
        { ...prior, query: 'c', clicks: 3 },
    ]);
    assert.deepEqual(queries.map(row => row.query), ['c', 'b', 'a']);
});
