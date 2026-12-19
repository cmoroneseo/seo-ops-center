import { normalizeTrackerQuery } from './tracker';
import { mergeDailyMetrics, positionChange, type BeforeAfterWindows, type TrackingMode } from './tracked-pages';
import type { SearchMetrics } from './types';

interface QueryFact {
    date: string;
    query: string;
    clicks: number;
    impressions: number;
    position: number;
}

export interface TrackedQueriesPayload {
    windows: BeforeAfterWindows;
    totals: Record<'pre' | 'post', Pick<SearchMetrics, 'clicks' | 'impressions'>>;
    queries: {
        query: string;
        pre: SearchMetrics | null;
        post: SearchMetrics | null;
        delta: { [K in keyof SearchMetrics]: number | null };
    }[];
}

function metrics(rows: QueryFact[]): SearchMetrics | null {
    if (!rows.length) return null;
    const totals = mergeDailyMetrics(rows);
    return { ...totals, ctr: totals.impressions ? totals.clicks / totals.impressions : null };
}

/** The edit or launch date starts the active window. A missing query isn't a measured zero. */
export function buildTrackedQueries(
    mode: TrackingMode,
    windows: BeforeAfterWindows,
    facts: readonly QueryFact[],
): TrackedQueriesPayload {
    const groups = new Map<string, { pre: QueryFact[]; post: QueryFact[] }>();
    const totals = { pre: { clicks: 0, impressions: 0 }, post: { clicks: 0, impressions: 0 } };
    for (const fact of facts) {
        if (fact.date < windows.preStart || fact.date > windows.postEnd || !fact.impressions) continue;
        const query = normalizeTrackerQuery(fact.query);
        if (!query) continue;
        const period = fact.date < windows.postStart ? 'pre' : 'post';
        const group = groups.get(query) ?? { pre: [], post: [] };
        group[period].push(fact);
        groups.set(query, group);
        // Count all queries before ranking, so truncation doesn't look like anonymization.
        totals[period].clicks += fact.clicks;
        totals[period].impressions += fact.impressions;
    }

    const queries: TrackedQueriesPayload['queries'] = [];
    for (const [query, group] of groups) {
        const post = metrics(group.post);
        if (mode === 'launch' && !post) continue;
        const pre = metrics(group.pre);
        queries.push({
            query, pre, post,
            delta: {
                clicks: pre && post ? post.clicks - pre.clicks : null,
                impressions: pre && post ? post.impressions - pre.impressions : null,
                ctr: pre?.ctr != null && post?.ctr != null ? post.ctr - pre.ctr : null,
                position: positionChange(pre?.position ?? null, post?.position ?? null).delta,
            },
        });
    }
    queries.sort((a, b) => (b.post?.clicks ?? -1) - (a.post?.clicks ?? -1)
        || (b.post?.impressions ?? -1) - (a.post?.impressions ?? -1)
        || (b.pre?.clicks ?? -1) - (a.pre?.clicks ?? -1)
        || (b.pre?.impressions ?? -1) - (a.pre?.impressions ?? -1)
        || a.query.localeCompare(b.query));
    return { windows, totals, queries: queries.slice(0, 20) };
}
