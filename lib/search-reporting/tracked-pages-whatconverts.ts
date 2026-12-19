import type { SyncStatus } from '@/lib/whatconverts/normalize';

export interface LeadCounts {
    calls: number;
    qualifiedCalls: number;
    forms: number;
    textMessages: number;
}

export interface TrackedWhatConverts {
    syncStatus: SyncStatus | 'unmapped' | 'unavailable';
    coveredDates: string[];
    // Only pages included in the read have an entry. Empty arrays are measured zeros on covered dates.
    daily: Record<string, (LeadCounts & { date: string })[]>;
}

export function whatConvertsWindowTotal(
    daily: ReadonlyMap<string, LeadCounts> | undefined,
    covered: ReadonlySet<string>,
    dates: readonly string[],
): LeadCounts | null {
    if (!daily || !dates.length || !dates.every(date => covered.has(date))) return null;
    const total = { calls: 0, qualifiedCalls: 0, forms: 0, textMessages: 0 };
    for (const date of dates) {
        const row = daily.get(date);
        if (!row) continue;
        total.calls += row.calls;
        total.qualifiedCalls += row.qualifiedCalls;
        total.forms += row.forms;
        total.textMessages += row.textMessages;
    }
    return total;
}

/**
 * Calendar Calls/Forms only. A WhatConverts range ends at the sync instant, so
 * the current Pacific day cannot be fully covered until that day ends. Drop
 * trailing uncovered dates on or after Pacific today; leave every other gap.
 */
export function completeCalendarLeadDates(
    dates: readonly string[],
    covered: ReadonlySet<string>,
    pacificToday: string,
): string[] {
    let end = dates.length;
    while (end > 0 && dates[end - 1] >= pacificToday && !covered.has(dates[end - 1])) end--;
    return dates.slice(0, end);
}
