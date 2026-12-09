import { monthBounds } from '@/lib/sync/months';
import { GSC_AI_START_DATE, type GscAiFact, type GscAiRange } from './ai-scope';
import { dateOffset, historyDates } from './history';

export const AI_LOW_VOLUME_CLICKS = 20;
const AI_CARD_WINDOW_DAYS = 90;
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export type GscAiFactRow = GscAiFact & { date: string };
export type AiSearchCardModel =
    | { state: 'loading' | 'error' | 'empty' | 'disconnected' }
    | {
        state: 'ready';
        range: GscAiRange;
        daysSynced: number;
        daysExpected: number;
        clicks: number;
        impressions: number;
        ctr: number | null;
        share: number | null;
        shareAboveWeb: boolean;
        lowVolume: boolean;
        months: { month: string; clicks: number | null }[];
        pages: { page: string; clicks: number; impressions: number }[];
    };

export function aiSearchCardRange(end: string): GscAiRange {
    const start = dateOffset(end, 1 - AI_CARD_WINDOW_DAYS);
    return { start: start < GSC_AI_START_DATE ? GSC_AI_START_DATE : start, end };
}

export function formatAiCardMonth(month: string): string {
    return monthFormat.format(new Date(`${month}-01T00:00:00Z`));
}

export function aiSearchCardLabels({ range, daysExpected, months }: Pick<Extract<AiSearchCardModel, { state: 'ready' }>, 'range' | 'daysExpected' | 'months'>) {
    const start = new Date(range.start);
    const end = new Date(range.end);
    const firstMonth = months[0];
    const monthlySince = firstMonth ? ` since ${formatAiCardMonth(firstMonth.month)}` : '';
    return {
        statsHeading: daysExpected < AI_CARD_WINDOW_DAYS ? `Since ${dayFormat.format(start)}` : `Last ${AI_CARD_WINDOW_DAYS} days`,
        statsRange: dayFormat.formatRange(start, end).replace(/\s*–\s*/g, ' – '),
        monthlyHeading: firstMonth ? `Monthly${monthlySince}` : 'Monthly AI clicks',
        monthlySummary: `View monthly values${monthlySince}`,
    };
}

/** Keep the measured ratio intact. The card caps its display and explains the lag. */
export function aiShareOfWebClicks(aiClicks: number, webClicks: number | null): number | null {
    return webClicks == null || webClicks <= 0 ? null : aiClicks / webClicks;
}

export function sumAiMetrics(rows: readonly Pick<GscAiFact, 'clicks' | 'impressions'>[]) {
    return rows.reduce((total, row) => ({
        clicks: total.clicks + row.clicks,
        impressions: total.impressions + row.impressions,
    }), { clicks: 0, impressions: 0 });
}

export function buildAiSearchCard(
    syncedDates: readonly string[],
    rows: readonly GscAiFactRow[],
    webDays: readonly { date: string; clicks: number }[],
): AiSearchCardModel {
    const end = syncedDates.reduce((latest, date) => date > latest ? date : latest, '');
    if (!end) return { state: 'empty' };
    const propertyRows = rows.filter(row => row.grain === 'property');

    const range = aiSearchCardRange(end);
    const dates = historyDates(range.start, range.end, AI_CARD_WINDOW_DAYS);
    const inRange = (row: { date: string }) => row.date >= range.start && row.date <= end;
    const { clicks, impressions } = sumAiMetrics(propertyRows.filter(inRange));
    const synced = new Set(syncedDates);
    const webByDate = new Map(webDays.map(day => [day.date, day.clicks]));
    const daysSynced = dates.filter(date => synced.has(date)).length;
    const webClicks = daysSynced === dates.length && dates.every(date => webByDate.has(date))
        ? dates.reduce((total, date) => total + (webByDate.get(date) ?? 0), 0)
        : null;

    const monthlyClicks = new Map(syncedDates.map(date => [date.slice(0, 7), 0]));
    for (const row of propertyRows) {
        const month = row.date.slice(0, 7);
        monthlyClicks.set(month, (monthlyClicks.get(month) ?? 0) + row.clicks);
    }
    const months = [];
    for (let month = GSC_AI_START_DATE.slice(0, 7); month <= end.slice(0, 7);) {
        months.push({ month, clicks: monthlyClicks.get(month) ?? null });
        month = dateOffset(monthBounds(month).end, 1).slice(0, 7);
    }

    const byPage = new Map<string, { page: string; clicks: number; impressions: number }>();
    for (const row of rows) {
        if (row.grain !== 'page' || !inRange(row)) continue;
        const page = byPage.get(row.page) ?? { page: row.page, clicks: 0, impressions: 0 };
        page.clicks += row.clicks;
        page.impressions += row.impressions;
        byPage.set(row.page, page);
    }
    const pages = [...byPage.values()]
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.page.localeCompare(b.page))
        .slice(0, 5);

    return {
        state: 'ready', range, daysSynced, daysExpected: dates.length, clicks, impressions,
        ctr: impressions > 0 ? clicks / impressions : null,
        share: aiShareOfWebClicks(clicks, webClicks),
        shareAboveWeb: webClicks !== null && clicks > webClicks,
        lowVolume: clicks < AI_LOW_VOLUME_CLICKS,
        months, pages,
    };
}
