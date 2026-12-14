'use client';
import { useState, useEffect } from 'react';
import { dashboardPortfolioPath } from '@/lib/agency-dashboard/request';
import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
const keys = ['clicks', 'impressions', 'position', 'ctr'] as const;
type Card = DashboardModel['cards'][number];

/**
 * Per-client value and change for the client tables. The change comes from the
 * card itself: its current and previous windows are the same windows, property
 * and days the agency total is built from (the total sums the paired cards).
 * It must not depend on the separate previous-period request, which only feeds
 * the dotted trend line: when that request failed or its buckets did not line
 * up, every row lost its change.
 *
 * Two readings come back per metric:
 * - delta / status: the chart tiles. Unchanged: any preliminary window withholds it.
 * - change / changeReason / preliminary: the Change column. A window that is only
 *   preliminary (Google's still-settling days) shows its change with a visible
 *   "preliminary" label, as the agency total does over the same days. A change
 *   that cannot be compared stays a dash with its reason: no current data, a
 *   partial current window (it can read as a false drop, and wins over
 *   preliminary), a missing or short previous window, or a zero previous value.
 */
/**
 * Change-column order. Preliminary changes are real numbers and sort by value
 * with measured ones; dashes (no change) stay last in either direction.
 */
export function compareChange(a: number | null | undefined, b: number | null | undefined, direction: 1 | -1): number {
    if (a == null || b == null) return Number(a == null) - Number(b == null);
    return direction * (a - b);
}

export function stats(card: Card, days: number, prior?: Card) {
    const covered = card.currentTotals?.days ?? 0;
    const previousDays = card.previousTotals?.days ?? 0;
    const coverage = !covered ? 'No Search Console measurements'
        : covered < days ? `Partial coverage · ${covered}/${days} days` : null;
    // Reasons a comparison is impossible, whatever the settling state.
    const gap = coverage
        || card.changeNote
        || (!previousDays ? 'Previous period unavailable'
            : previousDays < days ? `Partial previous period · ${previousDays}/${days} days` : null);
    const settling = card.preliminary ? 'Preliminary data' : prior?.preliminary ? 'Previous period preliminary' : null;
    const status = [card.preliminary && 'Preliminary data', coverage].filter(Boolean).join(' · ')
        || gap
        || (prior?.preliminary ? 'Previous period preliminary' : null);
    return keys.map((key) => {
        const m = card.metrics[key];
        const raw = key === 'position' ? m?.absolute : m?.change;
        const delta = raw == null || !Number.isFinite(raw) ? null : key === 'position' ? raw : raw * 100;
        const zeroBase = key !== 'position' && m?.previous === 0 && (m?.value ?? 0) !== 0;
        const unavailable = delta != null ? null : zeroBase ? 'Previous period was zero' : 'Comparison unavailable';
        const changeReason = gap || unavailable;
        return {
            value: m?.value ?? null,
            delta: status ? null : delta,
            status: status || unavailable,
            change: changeReason ? null : delta,
            changeReason,
            preliminary: !changeReason && settling != null,
            a: card.series[key] ?? [],
            b: prior?.series[key] ?? [],
        };
    });
}

export function useSearch(id: string, days: number, enabled: boolean) {
    const [data, set] = useState<{
        key: string;
        current?: DashboardModel;
        prior?: DashboardModel;
        failed?: boolean;
    }>();
    const [reload, retry] = useState(0);
    const key = id + ':' + days;
    useEffect(() => {
        if (!enabled || !id) return;
        const controller = new AbortController();
        const path = dashboardPortfolioPath(days + 'd', id) + '&ownerPilot=1';
        const load = async (url: string): Promise<DashboardModel> => {
            const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
            if (!response.ok) throw Error();
            return response.json();
        };
        set({ key });
        const previous = load(path + '&period=previous').catch(() => undefined);
        void Promise.all([load(path), previous])
            .then(([current, prior]) => {
                if (!controller.signal.aborted)
                    set({
                        key,
                        current,
                        prior:
                            prior &&
                            ((prior.buckets.length === current.buckets.length &&
                                prior.buckets[prior.buckets.length - 1] < current.buckets[0]) ||
                                (!current.buckets.length &&
                                    prior.analyticsOnly &&
                                    current.analyticsOnly &&
                                    prior.analyticsOnly.buckets[prior.analyticsOnly.buckets.length - 1] <
                                        current.analyticsOnly.buckets[0]))
                                ? prior
                                : undefined,
                    });
            })
            .catch(() => {
                if (!controller.signal.aborted) set({ key, failed: true });
            });
        return () => controller.abort();
    }, [enabled, id, days, key, reload]);
    const result = enabled && data?.key === key ? data : null;
    return { ...result, retry: () => retry((i) => i + 1) };
}
