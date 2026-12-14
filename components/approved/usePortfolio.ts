'use client';
import { useSearch as useOwnerSearch } from './useSearch';
import { useAgencyDashboardEnabled } from '@/components/agency-dashboard/use-enabled';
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

export function useSearch(id: string, days: number) {
    const enabled = useAgencyDashboardEnabled();
    return { ...useOwnerSearch(id, days, enabled), enabled };
}
