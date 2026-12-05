import type { TrackedKeywordGscRow } from '../keyword-tracking/gsc-read';
import { formatMeasuredPosition, rankingDistribution } from '../keyword-tracking/rankings';
import { coverWindow, lastFinalDate, rollingSpan, type WindowCoverage } from '../search-reporting/range';
import { dateOffset } from '../gsc/history';
import { buildCsv } from '../site-inventory/csv';

export const POSITION_TRACKING_PATH = '/reports/position-tracking';
export const POSITION_TRACKING_METHOD = 'Google Search Console averages web search rankings across all locations and devices';
export const POSITION_TRACKING_RANGES = ['7', '14', '28'] as const;
export type PositionTrackingRange = (typeof POSITION_TRACKING_RANGES)[number];
export type PositionMovement = 'Improved' | 'Declined' | 'Unchanged' | 'Newly measurable' | 'No longer measurable';

export interface PositionTrackingRow {
    id: string;
    keyword: string;
    currentPosition: number | null;
    priorPosition: number | null;
    positionDelta: number | null;
    movement: PositionMovement | null;
    impressions: number | null;
    clicks: number | null;
    bestUrl: string | null;
}

export interface PositionTrackingModel {
    current: WindowCoverage;
    prior: WindowCoverage;
    comparable: boolean;
    queryLimitedDays: number;
    rows: PositionTrackingRow[];
    distribution: ReturnType<typeof rankingDistribution> | null;
    summary: { tracked: number; measured: number; top3: number | null; top10: number | null; improved: number | null; declined: number | null };
}

export type PositionTrackingReport =
    | { state: 'no_keywords' }
    | { state: 'disconnected' }
    | { state: 'no_history' }
    | { state: 'ready'; model: PositionTrackingModel };

export function preferredClientId(initialClientId: string, clients: readonly { id: string }[]): string {
    return initialClientId || (clients.length === 1 ? clients[0].id : '');
}

export function isPositionTrackingRange(value: string): value is PositionTrackingRange {
    return POSITION_TRACKING_RANGES.some(range => range === value);
}

export interface PositionHistoryDay {
    date: string;
    isIncomplete: boolean;
    queryLimited: boolean;
}

export function positionTrackingWindows(days: PositionHistoryDay[], today: string, range: PositionTrackingRange) {
    const end = lastFinalDate(days, today);
    if (!end) return null;
    const current = coverWindow(rollingSpan(end, Number(range)), days);
    const prior = coverWindow(rollingSpan(dateOffset(current.start, -1), Number(range)), days);
    const queryLimitedDays = days.filter(day =>
        day.date >= prior.start && day.date <= current.end && !day.isIncomplete && day.queryLimited).length;
    return { current, prior, queryLimitedDays };
}

export function positionTrackingModel(
    metrics: readonly TrackedKeywordGscRow[],
    windows: NonNullable<ReturnType<typeof positionTrackingWindows>>,
): PositionTrackingModel {
    const { current, prior, queryLimitedDays } = windows;
    const comparable = current.final && prior.final;
    const rows = metrics.map((metric): PositionTrackingRow => {
        const asPosition = (position: number | null) => position != null && Number.isFinite(position) && position >= 1 ? position : null;
        const currentPosition = asPosition(metric.current.avgPosition);
        const priorPosition = asPosition(metric.compare.avgPosition);
        const positionDelta = comparable && currentPosition !== null && priorPosition !== null
            ? Math.round((priorPosition - currentPosition) * 10) / 10
            : null;
        const movement = !comparable ? null
            : positionDelta !== null ? positionDelta > 0 ? 'Improved' : positionDelta < 0 ? 'Declined' : 'Unchanged'
            : queryLimitedDays > 0 ? null
            : currentPosition !== null ? 'Newly measurable'
            : priorPosition !== null ? 'No longer measurable'
            : null;
        return {
            id: metric.id,
            keyword: metric.keyword,
            currentPosition,
            priorPosition,
            positionDelta,
            movement,
            impressions: metric.current.impressions,
            clicks: metric.current.clicks,
            bestUrl: safeReportUrl(metric.current.bestUrl),
        };
    }).sort((a, b) =>
        (a.currentPosition ?? Infinity) - (b.currentPosition ?? Infinity) || a.keyword.localeCompare(b.keyword));
    const measured = rows.filter(row => row.currentPosition !== null);
    return {
        ...windows,
        comparable,
        rows,
        distribution: measured.length ? rankingDistribution(measured.map(row => row.currentPosition)) : null,
        summary: {
            tracked: rows.length,
            measured: measured.length,
            top3: measured.length ? measured.filter(row => row.currentPosition! <= 3).length : null,
            top10: measured.length ? measured.filter(row => row.currentPosition! <= 10).length : null,
            improved: comparable && measured.length ? rows.filter(row => row.movement === 'Improved').length : null,
            declined: comparable && rows.some(row => row.priorPosition !== null)
                ? rows.filter(row => row.movement === 'Declined').length : null,
        },
    };
}

export function safeReportUrl(value: string | null): string | null {
    if (!value) return null;
    try {
        const url = new URL(value);
        return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
            ? url.href
            : null;
    } catch {
        return null;
    }
}

export function positionReportCsv(model: PositionTrackingModel, rows: PositionTrackingRow[], clientName: string): string {
    const { current, prior } = model;
    return buildCsv(
        ['Client', 'Keyword', 'Source', 'Search type', 'Locations', 'Devices',
            'Current start', 'Current end', 'Current final days', 'Current expected days',
            'Prior start', 'Prior end', 'Prior final days', 'Prior expected days', 'Query-limited days',
            'Current average position', 'Prior average position', 'Position improvement',
            'Movement', 'Current clicks', 'Current impressions', 'Best measured URL'],
        rows.map(row => [
            clientName, row.keyword, 'Google Search Console', 'Web', 'All', 'All',
            current.start, current.end, current.finalDays, current.daysExpected,
            prior.start, prior.end, prior.finalDays, prior.daysExpected, model.queryLimitedDays,
            row.currentPosition, row.priorPosition, row.positionDelta, row.movement,
            row.clicks, row.impressions, row.bestUrl,
        ]),
    );
}

export function positionReportText(value: number | null): string {
    return value == null ? '—' : formatMeasuredPosition(value);
}
