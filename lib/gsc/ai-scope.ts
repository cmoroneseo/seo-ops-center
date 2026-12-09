import { createGscHistoryRequest, dimensionKeys, historyDates, type FetchGscDayOptions } from './history';

export const GSC_AI_START_DATE = '2026-05-18';
const AI_DIMENSIONS = new Set(['date', 'page', 'device', 'country']);
const ROW_LIMIT = 25_000;

export interface GscAiRange {
    start: string;
    end: string;
}

export interface GscAiFact {
    grain: 'property' | 'page';
    page: string;
    clicks: number;
    impressions: number;
}

export interface GscAiDay {
    date: string;
    fetchedAt: string;
    facts: GscAiFact[];
}

export function buildGscAiRequest(range: GscAiRange, dimensions: readonly string[], startRow = 0, type = 'web') {
    if (type !== 'web') throw new Error('AI Search only supports web search');
    if (dimensions.some(dimension => !AI_DIMENSIONS.has(dimension))) throw new Error('Unsupported AI Search dimension');
    if (!Number.isSafeInteger(startRow) || startRow < 0) throw new Error('Invalid AI Search offset');
    historyDates(range.start, range.end);
    if (range.start < GSC_AI_START_DATE) throw new Error('AI Search data starts May 18, 2026');
    return {
        startDate: range.start,
        endDate: range.end,
        type: 'web',
        scope: 'generativeAi',
        dataState: 'final',
        aggregationType: dimensions.includes('page') ? 'byPage' : 'byProperty',
        dimensions: [...dimensions],
        rowLimit: ROW_LIMIT,
        startRow,
    } as const;
}

type FetchOptions = Pick<FetchGscDayOptions, 'fetch' | 'signal' | 'minIntervalMs'>;

export function createGscAiRangeFetcher(property: string, token: string, options: FetchOptions = {}) {
    const load = createGscHistoryRequest(property, token, options);

    return async (range: GscAiRange): Promise<GscAiDay[]> => {
        const fetchedAt = new Date().toISOString();
        const days = new Map<string, GscAiDay>(historyDates(range.start, range.end).map(date => [date, { date, fetchedAt, facts: [] }]));

        for (const grain of ['property', 'page'] as const) {
            const dimensions = grain === 'property' ? ['date'] : ['date', 'page'];
            const seen = new Set<string>();
            for (let startRow = 0; ; startRow += ROW_LIMIT) {
                const payload = await load(buildGscAiRequest(range, dimensions, startRow));
                const rows = payload.rows ?? [];
                const seenBefore = seen.size;
                if (!Array.isArray(rows) || rows.length > ROW_LIMIT) throw new Error('Invalid AI Search response');
                for (const row of rows) {
                    if (!row || typeof row !== 'object') throw new Error('Invalid AI Search row');
                    const [date, page = ''] = dimensionKeys(row, dimensions);
                    const day = days.get(date);
                    const { clicks, impressions } = row;
                    if (!day || !Number.isSafeInteger(clicks) || clicks < 0 || !Number.isSafeInteger(impressions) || impressions < 0) {
                        throw new Error('Invalid AI Search row');
                    }
                    const key = JSON.stringify([date, page]);
                    if (seen.has(key)) continue;
                    seen.add(key);
                    day.facts.push({ grain, page, clicks, impressions });
                }
                if (rows.length < ROW_LIMIT) break;
                if (seen.size === seenBefore) throw new Error('AI Search pagination did not advance');
            }
        }
        return [...days.values()];
    };
}
