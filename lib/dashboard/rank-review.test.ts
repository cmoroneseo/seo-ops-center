import { rankDistribution } from './rank-review';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    fromPositions,
    readRankingCsv,
    rankTag,
    rankingDraft,
    matchesRank,
    type Positions,
} from './rank-review';
import { semrushPositionCsv } from '../reports/position-tracking-semrush';
import { linkedWork } from './workflow';
import type { Task } from '../types';
const client = 'Demo, Inc.';
const live: Positions = {
    state: 'positions',
    priorDate: '2026-01-02',
    currentDate: '2026-02-01',
    locations: [
        {
            campaign: {
                id: '1',
                title: 'Stores',
                location: 'Anaheim, CA',
                engine: 'Google',
                device: 'Mobile',
                trackedTarget: 'example.com',
                businessName: null,
                language: 'English',
            },
            truncated: false,
            total: 1,
            rows: [
                {
                    keyword: 'store "shipping", setup',
                    position: 11,
                    priorPosition: 8,
                    movement: -3,
                    url: 'https://example.com/setup',
                    localPack: false,
                    priorLocalPack: false,
                    history: [],
                    volume: 310,
                },
            ],
        },
    ],
};
const csv = semrushPositionCsv(live.locations, client, live.priorDate, live.currentDate);
test('SEO Ops ranking exports round trip across commas, quotes and measured position changes', async () => {
    const saved = readRankingCsv(csv, client);
    const row = saved.rows[0];
    assert.deepEqual(saved.rows, fromPositions(live).rows);
    assert.ok(matchesRank(row, 'Within reach'));
    assert.ok(matchesRank(row, 'Lost top 10'));
    assert.ok(!matchesRank({ ...row, now: null }, 'Lost top 10'));
    assert.ok(!matchesRank({ ...row, before: null }, 'Lost top 10'));
    assert.ok(matchesRank({ ...row, now: 10 }, 'Top 10'));
    assert.ok(!matchesRank({ ...row, now: 21 }, 'Within reach'));
    const tag = await rankTag(row);
    const draft = rankingDraft('a', saved, row, tag);
    assert.match(draft.description, /2026-01-02 · #8 → 2026-02-01 · #11/);
    assert.match(draft.description, /Imported CSV/);
    const rankingUrl = draft.description.split('\n').find(line => line.startsWith('Ranking URL · '));
    assert.equal(new URL(rankingUrl!.slice('Ranking URL · '.length)).href, 'https://example.com/setup');
    assert.equal(tag, await rankTag({ ...row, now: 18, keyword: row.keyword.toUpperCase() }));
    assert.notEqual(tag, await rankTag({ ...row, location: 'Corona' }));
    const task = { clientId: 'a', tags: draft.tags, status: 'todo' } as Task;
    assert.equal(linkedWork([task], 'a', tag), task);
    assert.equal(linkedWork([task], 'b', tag), undefined);
});
test('ranking exports refuse mixed clients, malformed dates, invalid ranks, unrelated files and duplicates', () => {
    const line = csv.split('\r\n')[1];
    for (const file of [
        csv + line,
        csv.replace('2026-02-01', '2026-02-30'),
        csv.replace(',8,11,', ',8,0,'),
        csv + line.replace('Demo', 'Other'),
        csv + line.replace('2026-02-01', '2026-02-02'),
        'keyword,rank\nexample,12',
        '',
    ])
        assert.throws(() => readRankingCsv(file, client));
    assert.throws(() => readRankingCsv(csv, 'Another client'));
});

test('position bands count each campaign observation once, including missing ranks', () => {
    const row = fromPositions(live).rows[0];
    const rows = [1, 3, 4, 10, 11, 20, 21, null].map((now) => ({ ...row, now }));
    assert.deepEqual(rankDistribution(rows, 'now'), [2, 2, 2, 1, 1]);
    assert.deepEqual(rankDistribution(rows, 'before'), [0, 8, 0, 0, 0]);
});
