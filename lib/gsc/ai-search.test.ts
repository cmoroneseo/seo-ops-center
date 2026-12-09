import test from 'node:test';
import assert from 'node:assert/strict';
import { aiSearchCardLabels, aiShareOfWebClicks, buildAiSearchCard, type GscAiFactRow } from './ai-card';
import { buildGscAiRequest, createGscAiRangeFetcher, type GscAiFact } from './ai-scope';
import { backfillGscAiProperty, dailyGscAiRange, syncGscAiRange } from './ai-sync';
import { historyDates } from './history';

const property = 'sc-domain:example.test';
const range = { start: '2026-05-31', end: '2026-06-02' };

test('AI requests group only by supported dimensions and use web search', () => {
    assert.deepEqual(buildGscAiRequest(range, ['date', 'page'], 25_000), {
        startDate: '2026-05-31', endDate: '2026-06-02', scope: 'generativeAi', type: 'web',
        dataState: 'final', aggregationType: 'byPage', dimensions: ['date', 'page'], rowLimit: 25_000, startRow: 25_000,
    });
    assert.equal(buildGscAiRequest(range, ['date', 'device', 'country']).aggregationType, 'byProperty');
    for (const dimension of ['query', 'searchAppearance', 'hour']) {
        assert.throws(() => buildGscAiRequest(range, ['date', dimension]), /dimension/);
    }
    for (const type of ['image', 'video', 'news']) {
        assert.throws(() => buildGscAiRequest(range, ['date'], 0, type), /web search/);
    }
});

test('daily AI refresh uses 28 finalized Pacific days and respects the launch date', () => {
    assert.equal(dailyGscAiRange(new Date('2026-05-21T06:59:59Z')), null);
    assert.deepEqual(dailyGscAiRange(new Date('2026-05-21T07:00:00Z')), { start: '2026-05-18', end: '2026-05-18' });
    assert.deepEqual(dailyGscAiRange(new Date('2026-12-09T08:00:00Z')), { start: '2026-11-09', end: '2026-12-06' });
});

test('range sync follows the 25,000-row offset and clears omitted days on repeat', async () => {
    const calls: { dimensions: string[]; startRow: number }[] = [];
    const firstPage = Array.from({ length: 25_000 }, (_, index) => ({
        keys: [range.start, `https://example.test/page-${index}`], impressions: 8, clicks: 2,
    }));
    const fetchRange = createGscAiRangeFetcher(property, 'fake-token', {
        fetch: async (_url, init) => {
            const body = JSON.parse(String(init?.body));
            calls.push(body);
            if (body.dimensions.length === 1) {
                return Response.json({ rows: [{ keys: [range.start], impressions: 6, clicks: 2 }] });
            }
            return Response.json({ rows: body.startRow === 0 ? firstPage : [
                { keys: [range.end, 'https://example.test/other'], impressions: 4, clicks: 1 },
            ] });
        },
    });
    const stored = new Map<string, GscAiFact[]>([['2026-06-01', [{ grain: 'property', page: '', clicks: 2, impressions: 3 }]]]);
    const written: string[] = [];
    const run = () => syncGscAiRange(range, fetchRange, async day => {
        written.push(day.date);
        if (day.facts.length) stored.set(day.date, day.facts);
        else stored.delete(day.date);
    });

    assert.equal(await run(), 25_002);
    const initial = structuredClone(stored);
    assert.equal(await run(), 25_002);
    assert.deepEqual(stored, initial);
    assert.deepEqual(written, [...historyDates(range.start, range.end), ...historyDates(range.start, range.end)]);
    assert.equal(stored.has('2026-06-01'), false);
    assert.equal(stored.get(range.end)?.[0]?.page, 'https://example.test/other');
    assert.equal(stored.get(range.start)?.length, 25_001);
    assert.deepEqual(calls.map(call => [call.dimensions, call.startRow]), [
        [['date'], 0], [['date', 'page'], 0], [['date', 'page'], 25_000],
        [['date'], 0], [['date', 'page'], 0], [['date', 'page'], 25_000],
    ]);
});

test('backfill covers calendar month chunks, replaces the same days on rerun, and can count without writing', async () => {
    const calls: string[] = [];
    const stored = new Map<string, GscAiFact[]>();
    const input = {
        property, token: 'fake-token', ...range, now: new Date('2026-06-09T12:00:00Z'), minIntervalMs: 0,
        fetch: (async (_url, init) => {
            const { dimensions, startDate, endDate } = JSON.parse(String(init?.body));
            calls.push(`${startDate}:${endDate}`);
            return dimensions.length === 1 ? Response.json({ rows: [{ keys: [startDate], impressions: 8, clicks: 2 }] })
                : Response.json({});
        }) satisfies typeof fetch,
    };
    const writeDay: NonNullable<Parameters<typeof backfillGscAiProperty>[0]['writeDay']> = async day => {
        stored.set(day.date, day.facts);
    };
    assert.equal(await backfillGscAiProperty(input), 2);
    assert.equal(stored.size, 0);
    assert.deepEqual(calls.splice(0), ['2026-05-31:2026-05-31', '2026-05-31:2026-05-31', '2026-06-01:2026-06-02', '2026-06-01:2026-06-02']);
    assert.equal(await backfillGscAiProperty({ ...input, writeDay }), 2);
    const initial = structuredClone(stored);
    assert.equal(await backfillGscAiProperty({ ...input, writeDay }), 2);
    assert.deepEqual(stored, initial);
    assert.deepEqual(stored.get('2026-06-02'), []);
});

test('share is unavailable for zero or unknown web clicks and preserves values above 100%', () => {
    assert.equal(aiShareOfWebClicks(42, 0), null);
    assert.equal(aiShareOfWebClicks(42, null), null);
    assert.equal(aiShareOfWebClicks(0, 510), 0);
    assert.equal(aiShareOfWebClicks(42, 510), 42 / 510);
    assert.equal(aiShareOfWebClicks(42, 21), 2);
});

test('card labels a full 90-day stats window separately from the monthly history', () => {
    const card = buildAiSearchCard(['2026-11-30'], [], []);
    assert.equal(card.state, 'ready');
    assert.deepEqual(aiSearchCardLabels(card), {
        statsHeading: 'Last 90 days',
        statsRange: 'Sep 2 – Nov 30, 2026',
        monthlyHeading: 'Monthly since May 2026',
        monthlySummary: 'View monthly values since May 2026',
    });
    const labels = aiSearchCardLabels({ ...card, months: card.months.slice(1) });
    assert.equal(labels.monthlyHeading, 'Monthly since Jun 2026');
    assert.equal(labels.monthlySummary, 'View monthly values since Jun 2026');
});

test('card labels a short stats window using its clamped start date', () => {
    const card = buildAiSearchCard(['2026-06-02'], [], []);
    assert.equal(card.state, 'ready');
    const { statsHeading, statsRange } = aiSearchCardLabels(card);
    assert.equal(statsHeading, 'Since May 18, 2026');
    assert.equal(statsRange, 'May 18 – Jun 2, 2026');
});

test('the 90-day card uses property totals, ranks pages, and distinguishes low volume and missing coverage', () => {
    const dates = historyDates('2026-09-02', '2026-11-30', 90);
    const propertyRow = (clicks: number, date = '2026-11-29'): GscAiFactRow => ({
        date, grain: 'property', page: '', clicks, impressions: 200,
    });
    const pageRow = (page: string, clicks: number, impressions: number): GscAiFactRow => ({
        date: '2026-11-29', grain: 'page', page, clicks, impressions,
    });
    const rows = [
        propertyRow(19), propertyRow(100, '2026-08-30'), pageRow('/a', 5, 60), pageRow('/b', 5, 61),
        pageRow('/c', 4, 65), pageRow('/d', 4, 66), pageRow('/e', 3, 48), pageRow('/f', 2, 80),
    ];
    const webDays = dates.map(date => ({ date, clicks: date === '2026-11-29' ? 10 : 0 }));
    const card = buildAiSearchCard([...dates, '2026-08-30'], rows, webDays);
    assert.equal(card.state, 'ready');
    if (card.state !== 'ready') return;
    assert.deepEqual(card.range, { start: '2026-09-02', end: '2026-11-30' });
    assert.equal(card.clicks, 19);
    assert.equal(card.impressions, 200);
    assert.equal(card.ctr, 19 / 200);
    assert.equal(card.share, 1.9);
    assert.equal(card.shareAboveWeb, true);
    assert.equal(card.lowVolume, true);
    assert.deepEqual(card.months.map(month => month.clicks), [null, null, null, 100, 0, 0, 19]);
    assert.deepEqual(card.pages.map(page => page.page), ['/b', '/a', '/d', '/c', '/e']);

    const threshold = buildAiSearchCard(dates, [propertyRow(20)], webDays.slice(1));
    assert.equal(threshold.state, 'ready');
    if (threshold.state !== 'ready') return;
    assert.equal(threshold.lowVolume, false);
    assert.equal(threshold.share, null);
    assert.equal(buildAiSearchCard([], [], webDays).state, 'empty');
    const zero = buildAiSearchCard(dates, [], webDays);
    assert.equal(zero.state, 'ready');
    if (zero.state !== 'ready') return;
    assert.equal(zero.clicks, 0);
    assert.equal(zero.impressions, 0);
    assert.equal(zero.ctr, null);
    assert.equal(zero.share, 0);
    assert.equal(zero.lowVolume, true);
});
