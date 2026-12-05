import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { SearchQuery, SearchReportingAdmin } from '../search-reporting/load';
import { GSC_NOT_MEASURABLE, type KeywordGscWindow } from '../keyword-tracking/gsc-read';
import { dateOffset } from '../gsc/history';
import { createPositionTrackingHandler } from './position-tracking-route';
import { loadPositionTrackingReport } from './position-tracking-load';
import { preferredClientId, positionReportCsv, positionTrackingModel, positionTrackingWindows, safeReportUrl } from './position-tracking';

const today = '2026-11-30';
const orgId = '00000000-0000-4000-8000-000000000001';
const clientId = '00000000-0000-4000-8000-000000000002';
const otherId = '00000000-0000-4000-8000-000000000003';
const baseEnd = '2026-11-28';
const days = Array.from({ length: 14 }, (_, i) => ({ date: dateOffset(baseEnd, -i), isIncomplete: false, queryLimited: false }));
const windowOf = (p: number | null): KeywordGscWindow => p === null
    ? { status: GSC_NOT_MEASURABLE, clicks: null, impressions: null, avgPosition: null, bestUrl: null }
    : { status: 'measured', avgPosition: p, clicks: 0, impressions: 11, bestUrl: 'https://example.com/service/' };
const metric = (keyword: string, a: number | null, b: number | null) => ({
    id: keyword, keyword, normalizedKey: keyword, current: windowOf(a), compare: windowOf(b),
});

test('rolling comparison anchors to the newest finalized day, skips future days, and has no overlap', () => {
    const windows = positionTrackingWindows([
        ...days,
        { date: '2026-11-30', isIncomplete: true, queryLimited: false },
        { date: '2026-12-01', isIncomplete: false, queryLimited: false },
    ], today, '7')!;
    assert.deepEqual([windows.current.start, windows.current.end, windows.prior.start, windows.prior.end],
        ['2026-11-22', '2026-11-28', '2026-11-15', '2026-11-21']);
    assert.equal(windows.current.finalDays, 7);
    assert.equal(positionTrackingWindows([{ date: today, isIncomplete: true, queryLimited: true }], today, '7'), null);
});

test('lower positions improve, missing values stay null, and untracked ranks never inflate counts', () => {
    const model = positionTrackingModel([
        metric('gains', 3.0, 5.2), metric('dropped', 12, 6), metric('new', 9, null),
        metric('lost', null, 11), metric('missing', null, null),
    ], positionTrackingWindows(days, today, '7')!);
    assert.deepEqual(model.summary, { tracked: 5, measured: 3, top3: 1, top10: 2, improved: 1, declined: 1 });
    assert.deepEqual(model.rows.map(row => [row.keyword, row.positionDelta, row.movement]), [
        ['gains', 2.2, 'Improved'], ['new', null, 'Newly measurable'], ['dropped', -6, 'Declined'],
        ['lost', null, 'No longer measurable'], ['missing', null, null],
    ]);
    assert.equal(model.rows.at(-1)?.impressions, null);
    assert.equal(model.rows[0].clicks, 0);
});

test('partial history hides movement; capped query days hide only presence-based changes', () => {
    const data = [metric('gains', 3, 4), metric('new', 9, null)];
    const partial = positionTrackingWindows(days.slice(0, 13), today, '7')!;
    const limited = positionTrackingWindows(days.map((day, i) => i === 0 ? { ...day, queryLimited: true } : day), today, '7')!;
    assert.ok(positionTrackingModel(data, partial).rows.every(row => row.movement === null));
    assert.deepEqual(positionTrackingModel(data, limited).rows.map(row => row.movement), ['Improved', null]);
});

test('CSV carries source, period coverage, and formula-safe keywords; unsafe links are not navigable', () => {
    const model = positionTrackingModel([metric('=1+1', 3, null)], positionTrackingWindows(days, today, '7')!);
    const csv = positionReportCsv(model, model.rows, 'Client, Inc.');
    assert.match(csv, /"Client, Inc\.",'=1\+1,Google Search Console,Web,All,All,2026-11-22,2026-11-28,7,7/);
    assert.match(csv, /Prior expected days,Query-limited days/);
    const [, firstRow] = csv.split(/\r?\n/);
    assert.equal(new URL(firstRow.split(',').at(-1) ?? '').href, 'https://example.com/service/');
    assert.equal(safeReportUrl('javascript:alert(1)'), null);
    assert.equal(safeReportUrl('https://name:secret@example.com/'), null);
});

test('request uses the signed-in team, fails closed on another team, and does not cache reports', async () => {
    let loaded = 0;
    const handler = createPositionTrackingHandler({
        enabled: () => true,
        authorize: async () => ({ ok: true, organizationId: orgId, userId: 'u', role: 'member' }),
        load: async scope => {
            loaded += 1;
            assert.deepEqual(scope, { organizationId: orgId, clientId, range: '14' });
            return { ok: true, report: { state: 'no_history' } };
        },
    });
    const request = (team: string, days: string) => new Request(`https://example.com/api/reports/position-tracking?team=${team}&client=${clientId}&days=${days}`);
    assert.equal((await handler(request(otherId, '14'))).status, 409);
    assert.equal((await handler(request(orgId, '90'))).status, 400);
    const result = await handler(request(orgId, '14'));
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await result.json(), { state: 'no_history' });
    assert.equal(loaded, 1);
});

test('scoped loader never reads another client and restricts positions to active GSC terms and final days', async () => {
    const saved = process.env.NEXT_PUBLIC_KEYWORD_TRACKING;
    process.env.NEXT_PUBLIC_KEYWORD_TRACKING = 'true';
    const seen: { table: string; filters: Record<string, unknown> }[] = [];
    const db: SearchReportingAdmin = {
        from: table => ({
            select: columns => {
                const filters: Record<string, unknown> = {};
                const query: SearchQuery = {
                    eq: (column, value) => { filters[column] = value; return query; },
                    in: (column, value) => { filters[column] = value; return query; },
                    gte: () => query,
                    lte: () => query,
                    order: () => query,
                    maybeSingle: async () => {
                        seen.push({ table, filters });
                        const data = table === 'clients' ? (filters.id === clientId ? { id: clientId } : null) : { site_url: 'sc-domain:example.com' };
                        return { data, error: null };
                    },
                    range: async () => {
                        seen.push({ table, filters });
                        const data = table === 'tracking_targets' ? [{ id: 'track', retired_at: null }]
                            : table === 'tracked_keywords' ? [{ id: 'kw', keyword: 'repair' }]
                            : table === 'gsc_history_days' && columns.includes('query_limited') ? days.map(day => ({
                                data_date: day.date, is_incomplete: day.isIncomplete, query_limited: day.queryLimited,
                            }))
                            : table === 'gsc_history_days' ? [{ id: 'day', data_date: baseEnd }]
                            : [{ day_id: 'day', grain: 'query_page', page: 'https://example.com/service', query: 'repair', clicks: 1, impressions: 5, position: 2 }];
                        return { data, error: null };
                    },
                };
                return query;
            },
        }),
    };

    try {
        const common = { db, organizationId: orgId, now: new Date('2026-11-30T20:00:00Z'), range: '7' as const };
        assert.deepEqual(await loadPositionTrackingReport({ ...common, clientId: otherId }), { ok: false, status: 404, error: 'Client not found.' });
        assert.equal(seen.length, 1);
        seen.length = 0;
        const result = await loadPositionTrackingReport({ ...common, clientId });
        assert.ok(result.ok && result.report.state === 'ready');
        assert.equal(result.report.model.rows[0].currentPosition, 2);
        assert.ok(seen.filter(row => row.table !== 'gsc_history_facts').every(row => row.filters.organization_id === orgId));
        assert.ok(seen.filter(row => !['gsc_history_facts', 'clients'].includes(row.table)).every(row => row.filters.client_id === clientId));
        assert.ok(seen.some(r => r.table === 'tracking_targets' && r.filters.engine === 'gsc'));
        assert.ok(seen.some(r => r.table === 'tracked_keywords' && r.filters.active === true && r.filters.target_id === 'track'));
        assert.ok(seen.some(r => r.table === 'gsc_history_days' && r.filters.is_incomplete === false));
        assert.deepEqual(seen.find(row => row.table === 'gsc_history_facts')?.filters.day_id, ['day']);
    } finally {
        if (saved === undefined) delete process.env.NEXT_PUBLIC_KEYWORD_TRACKING;
        else process.env.NEXT_PUBLIC_KEYWORD_TRACKING = saved;
    }
});

test('both reports entry points expose the position report independently of Search Console tracking', () => {
    for (const file of ['ReportsIndex.tsx', 'close/CloseBoard.tsx']) {
        const jsx = readFileSync(new URL(`../../components/reports/${file}`, import.meta.url), 'utf8');
        assert.match(jsx, /href=\{POSITION_TRACKING_PATH\}.*Position Tracking Report/);
    }
});

test('the requested client takes precedence over a sole-client default', () => {
    assert.equal(preferredClientId('requested', [{ id: 'one' }]), 'requested');
    assert.equal(preferredClientId('', [{ id: 'one' }]), 'one');
    assert.equal(preferredClientId('', [{ id: 'one' }, { id: 'two' }]), '');
});
