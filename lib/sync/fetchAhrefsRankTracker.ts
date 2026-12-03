import { createAdminClient } from '@/lib/supabase/admin';
import { mapAhrefsKeywordMetrics } from './ahrefs-metrics';

export interface RankTrackerRow {
    keyword: string;
    /** Position on the period-end date. Null when Ahrefs returned no rank. A missing rank is not stored as 0. */
    position: number | null;
    /** Start-of-period position, or null if not ranking then. */
    positionPrev: number | null;
    /** positionPrev - position: positive = moved up (improved), negative = moved down. */
    positionDiff: number | null;
    /**
     * Monthly searches for the latest month (`volume_mode` default `monthly`).
     * Not a daily count, and not the 12-month average from `volume_mode=average`.
     * Null when Ahrefs has no measurement.
     */
    volume: number | null;
    url: string | null;
    /** e.g. "Corona, California, United States" — set when the project tracks multiple locations. */
    location: string | null;
    /** Only populated when requested via options.columns. */
    traffic: number | null;
    /** Keyword Difficulty on Ahrefs' 0–100 scale. Null when unmeasured. */
    keywordDifficulty: number | null;
    /** Optional detail used by the standalone Position Tracking report. */
    locationPrevious?: string | null;
    checkedAt?: string | null;
    checkedAtPrevious?: string | null;
}

export type RankTrackerResult =
    | { status: 'not_configured' }
    | { status: 'error'; message: string }
    | { status: 'ok'; rows: RankTrackerRow[] };

export type RankTrackerSortField = 'traffic' | 'volume' | 'position' | 'keyword_difficulty';

export interface RankTrackerOptions {
    device?: 'desktop' | 'mobile';
    limit?: number;
    sortBy?: RankTrackerSortField;
    sortDir?: 'asc' | 'desc';
    /** Extra optional columns to fetch beyond the always-included core set. */
    columns?: ('traffic' | 'keyword_difficulty')[];
    /** Explicitly scope the credentials query when the caller knows the authorized organization. */
    organizationId?: string;
    includeSnapshotDetails?: boolean;
}

/**
 * Pull tracked-keyword positions for a client's Ahrefs Rank Tracker project,
 * comparing start vs end of the given date range. We don't manage the
 * keyword list ourselves — it's whatever the agency already tracks in the
 * Ahrefs Rank Tracker project connected via Settings.
 *
 * This is fetched live per report view (not stored), since Ahrefs already
 * retains the position history — no need to snapshot it ourselves.
 *
 * Verified live against a real project which of the endpoint's query params
 * actually take effect vs. are silently ignored:
 *   - device, limit, order_by: genuinely respected
 *   - tag / position_from / position_to / url / serp_features / location /
 *     country as FILTERS: silently ignored (still return everything) — not
 *     exposed as options here for that reason. `location` is only usable as
 *     an output column via `select`, not a filter.
 */
export async function fetchAhrefsRankTracker(
    clientId: string,
    dateStart: string, // 'YYYY-MM-DD'
    dateEnd: string,   // 'YYYY-MM-DD'
    opts: RankTrackerOptions = {},
): Promise<RankTrackerResult> {
    const admin = createAdminClient();
    // No sync_status filter — that field reflects the domain-metrics fetch
    // (fetchAhrefs.ts), a separate feature. Rank Tracker just needs its own
    // credentials to be present, regardless of whether the other one is erroring.
    const integration = admin
        .from('client_integrations')
        .select('credentials')
        .eq('client_id', clientId)
        .eq('service', 'ahrefs');
    const { data: row, error } = await (opts.organizationId
        ? integration.eq('organization_id', opts.organizationId)
        : integration).maybeSingle();
    if (error) return { status: 'error', message: 'Could not read the Rank Tracker connection.' };

    const creds = (row?.credentials ?? {}) as Record<string, any>;
    const apiKey = creds.api_key as string | undefined;
    const projectId = creds.rank_tracker_project_id as string | undefined;
    if (!apiKey || !projectId) return { status: 'not_configured' };

    const device = opts.device ?? 'desktop';
    const limit = opts.limit ?? 100;
    const sortBy = opts.sortBy ?? 'traffic';
    const sortDir = opts.sortDir ?? 'desc';
    const extraColumns = opts.columns ?? [];

    const snapshotColumns = opts.includeSnapshotDetails
        ? ['location_prev', 'serp_updated', 'serp_updated_prev']
        : [];
    const select = ['keyword', 'position', 'position_prev', 'volume', 'url', 'location', ...extraColumns, ...snapshotColumns].join(',');

    const params = new URLSearchParams({
        date: dateEnd,
        date_compared: dateStart,
        device,
        limit: String(limit),
        order_by: `${sortBy}:${sortDir}`,
        project_id: projectId,
        select,
    });

    const res = await fetch(`https://api.ahrefs.com/v3/rank-tracker/overview?${params}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        ...(opts.includeSnapshotDetails ? { signal: AbortSignal.timeout(15_000) } : {}),
    });

    if (!res.ok) {
        const text = await res.text();
        return { status: 'error', message: `Ahrefs API error: ${text.slice(0, 200)}` };
    }

    const data = await res.json();
    const keywords: any[] = data.overviews ?? [];

    const rows: RankTrackerRow[] = keywords.map(k => {
        const position = k.position ?? null;
        const positionPrev = k.position_prev ?? null;
        const positionDiff = position != null && positionPrev != null ? positionPrev - position : null;
        return {
            keyword: k.keyword,
            position,
            positionPrev,
            positionDiff,
            ...mapAhrefsKeywordMetrics(k),
            url: k.url ?? null,
            location: k.location ?? null,
            traffic: k.traffic ?? null,
            ...(opts.includeSnapshotDetails ? {
                locationPrevious: k.location_prev ?? null,
                checkedAt: k.serp_updated ?? null,
                checkedAtPrevious: k.serp_updated_prev ?? null,
            } : {}),
        };
    });

    return { status: 'ok', rows };
}
