'use client';
import { useState, useEffect } from 'react';
import { dashboardPortfolioPath } from '@/lib/agency-dashboard/request';
import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
const keys = ['clicks', 'impressions', 'position', 'ctr'] as const;
type Card = DashboardModel['cards'][number];

export function stats(card: Card, days: number, prior?: Card) {
    const covered = card.currentTotals?.days ?? 0;
    const previousDays = prior?.currentTotals?.days ?? 0;
    const coverage = !covered ? 'No Search Console measurements'
        : covered < days ? `Partial coverage · ${covered}/${days} days` : null;
    const status = [card.preliminary && 'Preliminary data', coverage].filter(Boolean).join(' · ')
        || (!previousDays ? 'Previous period unavailable'
            : prior?.preliminary ? 'Previous period preliminary'
            : previousDays < days ? `Partial previous period · ${previousDays}/${days} days` : null);
    return keys.map((key) => {
        const m = card.metrics[key];
        const delta = key === 'position' ? m?.absolute : m?.change == null ? null : m.change * 100;
        return {
            value: m?.value ?? null,
            delta: status ? null : delta,
            status: status || (delta == null ? 'Comparison unavailable' : null),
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
