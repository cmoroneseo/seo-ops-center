'use client';
import { useState, useEffect } from 'react';
import { useAgencyDashboardEnabled } from '@/components/agency-dashboard/use-enabled';
import { dashboardPortfolioPath } from '@/lib/agency-dashboard/request';
import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
const keys = ['clicks', 'impressions', 'position', 'ctr'] as const;
type Metrics = DashboardModel['kpis'];
type Series = DashboardModel['kpiSeries'];

export function stats(metrics?: Metrics, series?: Series, prior?: Series) {
    return keys.map((key) => {
        const m = metrics?.[key];
        return {
            value: m?.value ?? null,
            delta: key === 'position' ? (m?.absolute ?? null) : m?.change == null ? null : m.change * 100,
            a: series?.[key] ?? [],
            b: prior?.[key] ?? [],
        };
    });
}

export function useSearch(id: string, days: number, compare: boolean) {
    const enabled = useAgencyDashboardEnabled();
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
        const previous = compare
            ? load(path + '&period=previous').catch(() => undefined)
            : Promise.resolve(undefined);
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
    }, [enabled, id, days, key, reload, compare]);
    const result = enabled && data?.key === key ? data : null;
    return { ...result, enabled, retry: () => retry((i) => i + 1) };
}
