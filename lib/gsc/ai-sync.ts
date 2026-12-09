import { monthBounds } from '@/lib/sync/months';
import { V2_REQUEST_GAP_MS } from './background';
import { createGscAiRangeFetcher, GSC_AI_START_DATE, type GscAiDay, type GscAiRange } from './ai-scope';
import { dateOffset, finalHistoryDate, historyDates } from './history';

type FetchRange = (range: GscAiRange) => Promise<GscAiDay[]>;
type WriteDay = (day: GscAiDay) => Promise<void | boolean>;

export function dailyGscAiRange(now: Date): GscAiRange | null {
    const end = finalHistoryDate(now);
    const start = dateOffset(end, -27);
    return end < GSC_AI_START_DATE ? null : { start: start < GSC_AI_START_DATE ? GSC_AI_START_DATE : start, end };
}

export async function syncGscAiRange(range: GscAiRange, fetchRange: FetchRange, writeDay?: WriteDay, signal?: AbortSignal) {
    const days = await fetchRange(range);
    let rows = 0;
    for (const day of days) {
        signal?.throwIfAborted();
        if (writeDay) await writeDay(day);
        rows += day.facts.length;
    }
    return rows;
}

/** An omitted writer makes this a read-only dry run. Month-sized requests share one pacer. */
export async function backfillGscAiProperty(input: {
    property: string;
    token: string;
    start?: string;
    end?: string;
    now?: Date;
    fetch?: typeof fetch;
    minIntervalMs?: number;
    writeDay?: WriteDay;
}): Promise<number> {
    const { property, token, writeDay, now = new Date(), start = GSC_AI_START_DATE, end = finalHistoryDate(now) } = input;
    historyDates(start, start);
    historyDates(end, end);
    if (start < GSC_AI_START_DATE || end > finalHistoryDate(now) || start > end) throw new Error('Invalid AI Search backfill range');
    const fetchRange = createGscAiRangeFetcher(property, token, { fetch: input.fetch, minIntervalMs: input.minIntervalMs ?? V2_REQUEST_GAP_MS });

    let rows = 0;
    for (let first = start; first <= end;) {
        const last = monthBounds(first.slice(0, 7)).end;
        const through = last < end ? last : end;
        rows += await syncGscAiRange({ start: first, end: through }, fetchRange, writeDay);
        first = dateOffset(through, 1);
    }
    return rows;
}
