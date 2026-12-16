import { dateOffset, finalHistoryDate, historyWindow } from './history';
import { gscHistoryV2BackfillEnabled } from './flags';

/** Today's daily sync. The 16-month window is a separate backfill flag. */
export const DAILY_HISTORY_DAYS = 480;
/** GSC keeps about 16 months. 486 days includes today, so the oldest offset is 485. */
export const V2_BACKFILL_HISTORY_DAYS = 486;
export const V2_BACKFILL_DAYS_PER_CLAIM = 2;
/** 100ms gap is at most 600 requests/minute, under the 1,200 QPM per-site quota. */
export const V2_REQUEST_GAP_MS = 100;
/**
 * The old daily cron would not start a day unless this much time remained, so a
 * 90s budget saved one day. The backfill route uses BACKFILL_MIN_DAY_MS instead.
 */
export const V2_DAY_BUDGET_MS = 70_000;
const HOURLY_REFRESH_MS = 60 * 60 * 1000;
const RECENT_HISTORY_DAYS = 7;
const OLDER_FINAL_LOOKBACK_DAYS = 90;
const OLDER_FINAL_RECHECK_MS = 7 * 24 * HOURLY_REFRESH_MS;
export const BACKGROUND_DAYS_PER_CLAIM = 4;

export function backgroundWindowLength(env: NodeJS.ProcessEnv = process.env): number {
    return gscHistoryV2BackfillEnabled(env) ? V2_BACKFILL_HISTORY_DAYS : DAILY_HISTORY_DAYS;
}

/** Recent data first; retain a conservative window inside GSC's available history. */
export function backgroundHistoryDates(now = new Date(), windowDays = DAILY_HISTORY_DAYS): string[] {
    const { end } = historyWindow(now);
    return Array.from({ length: windowDays }, (_, index) => dateOffset(end, -index));
}

/**
 * Newest-first chunk. `cursor` is the last day successfully saved.
 * Null starts at the newest day. A killed run resumes at the next older day.
 */
export function planV2Backfill(
    dates: string[],
    cursor: string | null,
    limit = V2_BACKFILL_DAYS_PER_CLAIM,
): { dates: string[]; cursor: string | null; done: boolean } {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid backfill limit');
    let start = 0;
    if (cursor) {
        const saved = dates.indexOf(cursor);
        if (saved >= 0) start = saved + 1;
        else {
            start = dates.findIndex(date => date < cursor);
            if (start < 0) start = dates.length;
        }
    }
    const slice = dates.slice(start, start + limit);
    const done = slice.length === 0;
    return { dates: slice, cursor: done ? cursor : slice[slice.length - 1], done };
}

export function planBackgroundDays(
    dates: string[], existing: BackgroundDay[], now = new Date(), limit = BACKGROUND_DAYS_PER_CLAIM,
): string[] {
    const known = new Map(existing.map(day => [day.data_date, day]));
    const finalThrough = finalHistoryDate(now);
    const nowMs = now.getTime();
    const needsFinal = (date: string) => date <= finalThrough && known.get(date)?.is_incomplete === true;
    const dueForFinal = dates.filter(date => needsFinal(date)
        && Date.parse(known.get(date)?.imported_at ?? '') <= nowMs - HOURLY_REFRESH_MS);
    const recent = dates.slice(0, RECENT_HISTORY_DAYS);
    const recentMissing = recent.filter(date => !known.has(date));
    const olderMissing = dates.slice(recent.length).filter(date => !known.has(date));
    const stale = recent.flatMap(date => {
        const imported = Date.parse(known.get(date)?.imported_at ?? '');
        const maxAgeMs = date > finalThrough ? HOURLY_REFRESH_MS : 86400000;
        return !needsFinal(date) && imported <= nowMs - maxAgeMs ? [{ date, imported }] : [];
    }).sort((a, b) => a.imported - b.imported).map(day => day.date);
    // Reserve recent work ahead of historical fill and rotate stale revisions by import age.
    return [
        ...dueForFinal, ...recentMissing.slice(0, 1), ...stale.slice(0, 1),
        ...recentMissing.slice(1), ...olderMissing, ...stale.slice(1),
    ].slice(0, limit);
}

export type BackgroundDay = { data_date: string; imported_at: string; is_incomplete: boolean };
export type EmptyCheckDay = BackgroundDay & { has_facts: boolean };

/**
 * Empty final days are re-pulled in one pass once the property has any stored facts.
 * The pass walks oldest first and records the last checked date on the daily job's
 * unused cursor_date. EMPTY_REPULL_DONE means the pass finished; later checks are weekly.
 */
export const EMPTY_REPULL_DONE = '1970-01-01';
/** Matches the backfill message cap, so one claim stays well under the per-site quota. */
export const EMPTY_REPULL_DAYS_PER_CLAIM = 12;
/** Isolated empty days on a property that already has data are re-checked at most this often. */
export const EMPTY_WEEKLY_DAYS_PER_CLAIM = 2;
const EMPTY_WEEKLY_RECHECK_MS = 7 * 24 * HOURLY_REFRESH_MS;

/**
 * One claim of empty-day repair.
 * - No stored facts: nothing. The newest-days refresh is the probe.
 * - Facts exist and the pass is not done: re-pull stored empty final days oldest first,
 *   including days older than 90, without waiting 7 days. Skip days already chosen this claim.
 * - Pass done: re-check a couple of empty final days whose last import is at least 7 days old.
 */
export function planEmptyFinalDays(
    dates: string[],
    existing: EmptyCheckDay[],
    now: Date,
    cursor: string | null,
    alreadySelected: readonly string[] = [],
): { dates: string[]; cursor: string | null; remaining: boolean; mode: 'none' | 'pass' | 'weekly' } {
    const known = new Map(existing.map(day => [day.data_date, day]));
    const finalThrough = finalHistoryDate(now);
    const selected = new Set(alreadySelected);
    if (!existing.some(day => day.has_facts)) {
        return { dates: [], cursor, remaining: false, mode: 'none' };
    }
    const emptyFinal = (date: string) => {
        const day = known.get(date);
        return !!day && !day.is_incomplete && !day.has_facts && date <= finalThrough && !selected.has(date);
    };
    if (cursor !== EMPTY_REPULL_DONE) {
        const oldestFirst = [...dates].reverse();
        let start = 0;
        if (cursor) {
            const seen = oldestFirst.indexOf(cursor);
            start = seen >= 0 ? seen + 1 : oldestFirst.findIndex(date => date > cursor);
            if (start < 0) start = oldestFirst.length;
        }
        const picked: string[] = [];
        let last = cursor;
        let index = start;
        for (; index < oldestFirst.length; index++) {
            const date = oldestFirst[index];
            if (!emptyFinal(date)) {
                last = date;
                continue;
            }
            if (picked.length >= EMPTY_REPULL_DAYS_PER_CLAIM) break;
            picked.push(date);
            last = date;
        }
        const finished = index >= oldestFirst.length;
        return {
            dates: picked,
            cursor: finished ? EMPTY_REPULL_DONE : last,
            remaining: !finished,
            mode: 'pass',
        };
    }
    const cutoff = now.getTime() - EMPTY_WEEKLY_RECHECK_MS;
    const weekly = dates.filter(date => emptyFinal(date) && Date.parse(known.get(date)!.imported_at) <= cutoff)
        .sort((a, b) => Date.parse(known.get(a)!.imported_at) - Date.parse(known.get(b)!.imported_at) || a.localeCompare(b))
        .slice(0, EMPTY_WEEKLY_DAYS_PER_CLAIM);
    return { dates: weekly, cursor: EMPTY_REPULL_DONE, remaining: false, mode: 'weekly' };
}

/** Optional repair within the last 90 Pacific dates, after seven days without an import. */
export function planOlderFinalDay(dates: string[], existing: BackgroundDay[], now: Date): string | null {
    const eligible = new Set(dates.slice(RECENT_HISTORY_DAYS, OLDER_FINAL_LOOKBACK_DAYS));
    const cutoff = now.getTime() - OLDER_FINAL_RECHECK_MS;
    const oldest = existing.filter(day => !day.is_incomplete && eligible.has(day.data_date)
        && Date.parse(day.imported_at) <= cutoff)
        .sort((a, b) => Date.parse(a.imported_at) - Date.parse(b.imported_at) || a.data_date.localeCompare(b.data_date))[0];
    return oldest?.data_date ?? null;
}

export function retryDelaySeconds(attempts: number): number {
    return Math.min(86400, 60 * 2 ** Math.min(Math.max(attempts - 1, 0), 11));
}
