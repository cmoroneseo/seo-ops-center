import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createMemoryRankingsCache, isSemrushRankingsPage, semrushRankingsCacheKey, semrushRankingsCacheTtl,
} from './position-tracking-semrush-cache';
import { SEMRUSH_POSITION_PAGE_SIZE } from './position-tracking-semrush';

const input = {
    organizationId: 'org-1', campaignId: '42_7', priorDate: '2026-11-01', currentDate: '2026-11-28', offset: 0,
};

test('cache keys include every page parameter and exclude credentials', () => {
    const config = { apiKey: 'fixture-key', projectId: 'fixture-project' };
    const key = semrushRankingsCacheKey({ ...input, ...config });
    assert.equal(key, semrushRankingsCacheKey({ ...input, limit: SEMRUSH_POSITION_PAGE_SIZE, channel: 'ORGANIC' }));
    assert.ok(!key.includes(config.apiKey));
    assert.ok(!key.includes(config.projectId));
    for (const change of [
        { organizationId: 'org-2' }, { campaignId: '42_8' }, { priorDate: '2026-11-02' },
        { currentDate: '2026-11-29' }, { offset: 25 }, { businessName: 'Fake Business' }, { limit: 20 }, { channel: 'PAID' },
    ]) {
        assert.notEqual(semrushRankingsCacheKey({ ...input, ...change }), key);
    }
});

test('cache keys carry a version so values cached before a parsing change are never served', () => {
    assert.equal(JSON.parse(semrushRankingsCacheKey(input))[0], 3);
});

test('TTL is 30 days for past snapshots, six hours for today, and absent for future snapshots', () => {
    const today = '2026-12-01';
    const future = '2026-12-02';
    assert.equal(semrushRankingsCacheTtl(input.priorDate, input.currentDate, today), 2_592_000);
    assert.equal(semrushRankingsCacheTtl(input.priorDate, today, today), 21_600);
    assert.equal(semrushRankingsCacheTtl(today, input.currentDate, today), 21_600);
    assert.equal(semrushRankingsCacheTtl(today, future, today), null);
    assert.equal(semrushRankingsCacheTtl(future, input.currentDate, today), null);
});

test('memory cache expires a page at its TTL', async () => {
    let now = 0;
    const cache = createMemoryRankingsCache(() => now);
    const key = semrushRankingsCacheKey(input);
    const page = { rows: [], total: 0, consumedRows: 0 };
    await cache.set(key, page, 21_600);
    now = 21_599_999;
    assert.deepEqual(await cache.get(key), page);
    now += 1;
    assert.equal(await cache.get(key), undefined);
});

test('page validation rejects malformed cache values', () => {
    const page = { rows: [], total: 0, consumedRows: 0 };
    assert.ok(isSemrushRankingsPage(page));
    for (const invalid of [
        null, { ...page, rows: {} }, { ...page, total: '0' }, { ...page, total: Infinity },
        { ...page, consumedRows: 1 }, { ...page, consumedRows: 1, rows: [{}] },
    ]) {
        assert.equal(isSemrushRankingsPage(invalid), false);
    }
});

test('page validation requires map flags, volume and parsed history', () => {
    const row = {
        keyword: 'test', priorPosition: null, position: 4, movement: null, url: null,
        priorLocalPack: false, localPack: true, volume: 0,
        history: [{ date: input.currentDate, position: 4 }],
    };
    const page = { rows: [row], total: 1, consumedRows: 1 };
    assert.ok(isSemrushRankingsPage(page));
    for (const change of [
        { priorLocalPack: undefined }, { localPack: 1 }, { volume: -1 }, { volume: 1.5 }, { volume: undefined },
        { history: undefined }, { history: [{ date: 0, position: 4 }] },
        { history: [{ date: input.currentDate, position: 4.5 }] },
    ]) {
        assert.equal(isSemrushRankingsPage({ ...page, rows: [{ ...row, ...change }] }), false);
    }
});
