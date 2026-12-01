import type { SupabaseClient } from '@supabase/supabase-js';

import type { CsvLinkObservation } from '@/lib/site-inventory/csv';
import { calculateCrawlHealth } from '@/lib/site-inventory/health';
import type { SiteCrawlRun, SiteCrawlRunStatus, SiteDiscoverySource, SiteInventoryPayload, SitePageObservation } from '@/lib/types';

export function rowToSiteCrawlRun(row: Record<string, unknown>, excludedAssetCount = 0): SiteCrawlRun {
    return {
        id: String(row.id),
        organizationId: String(row.organization_id),
        clientId: String(row.client_id),
        seedUrl: String(row.seed_url),
        configuredHost: String(row.configured_host),
        urlLimit: Number(row.url_limit),
        status: row.status as SiteCrawlRunStatus,
        discoveredCount: Number(row.discovered_count),
        processedCount: Number(row.processed_count),
        failedCount: Number(row.failed_count),
        blockedCount: Number(row.blocked_count),
        excludedAssetCount,
        capReached: Boolean(row.cap_reached),
        assetExclusionCapReached: Boolean(row.asset_exclusion_cap_reached),
        ...(row.stop_reason ? { stopReason: String(row.stop_reason) } : {}),
        ...(row.error_summary ? { errorSummary: String(row.error_summary) } : {}),
        ...(row.started_at ? { startedAt: String(row.started_at) } : {}),
        ...(row.completed_at ? { completedAt: String(row.completed_at) } : {}),
        ...(row.last_progress_at ? { lastProgressAt: String(row.last_progress_at) } : {}),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
    };
}

export function rowsToSitePageObservations(input: {
    seedUrl: string;
    snapshots: Array<Record<string, unknown>>;
    urls: Array<Record<string, unknown>>;
    links: Array<Record<string, unknown>>;
}): SitePageObservation[] {
    const urls = new Map(input.urls.map(row => [String(row.id), row]));
    const inbound = new Map<string, number>();
    const byUrl = new Map<string, Record<string, unknown>>();
    const byPage = new Map<string, Record<string, unknown>>();
    for (const row of input.snapshots) {
        // Snapshots arrive oldest first, so later entries win.
        byUrl.set(String(row.requested_url), row);
        if (row.site_page_id) byPage.set(String(row.site_page_id), row);
    }
    const outgoing = new Map<string, {
        checkedOccurrences: number;
        brokenCount: number;
        broken: NonNullable<SitePageObservation['brokenInternalLinks']>;
    }>();
    for (const link of input.links) {
        const destination = String(link.destination_normalized_url);
        inbound.set(destination, (inbound.get(destination) ?? 0) + 1);
        const source = String(link.source_snapshot_id);
        const target = byUrl.get(destination) ?? byPage.get(String(link.destination_page_id));
        if (!target) continue;
        const statusCode = typeof target.status_code === 'number' ? target.status_code : undefined;
        const broken = target.fetch_status === 'failed' || (statusCode !== undefined && statusCode >= 400);
        if (!broken && statusCode === undefined) continue;
        const result = outgoing.get(source) ?? { checkedOccurrences: 0, brokenCount: 0, broken: [] };
        result.checkedOccurrences += Number(link.occurrence_count ?? 1);
        if (broken) {
            result.brokenCount += 1;
            if (result.broken.length < 50) result.broken.push({
                destinationUrl: String(link.destination_raw_url ?? destination),
                ...(statusCode !== undefined ? { statusCode } : {}),
                anchorText: String(link.anchor_text ?? ''),
            });
        }
        outgoing.set(source, result);
    }
    return input.snapshots.map(row => {
        const url = urls.get(String(row.site_page_url_id)) ?? {};
        const normalizedUrl = String(url.normalized_url ?? row.requested_url);
        const linkCheck = outgoing.get(String(row.id));
        return {
            snapshotId: String(row.id),
            pageId: String(row.site_page_id),
            pageUrlId: String(row.site_page_url_id),
            requestedUrl: String(row.requested_url),
            ...(row.final_url ? { finalUrl: String(row.final_url) } : {}),
            normalizedUrl,
            isHomepage: normalizedUrl === input.seedUrl,
            discoverySources: (url.discovery_sources ?? []) as SiteDiscoverySource[],
            observedAt: String(row.observed_at),
            fetchStatus: row.fetch_status as SitePageObservation['fetchStatus'],
            ...(row.status_code !== null && row.status_code !== undefined ? { statusCode: Number(row.status_code) } : {}),
            ...(row.content_type ? { contentType: String(row.content_type) } : {}),
            ...(row.response_bytes !== null && row.response_bytes !== undefined ? { responseBytes: Number(row.response_bytes) } : {}),
            redirectHops: Array.isArray(row.redirect_hops) ? row.redirect_hops.map(String) : [],
            ...(typeof row.robots_allowed === 'boolean' ? { robotsAllowed: row.robots_allowed } : {}),
            robotsDirectives: (row.robots_directives ?? []) as string[],
            ...(row.canonical_url ? { canonicalUrl: String(row.canonical_url) } : {}),
            ...(row.canonical_issue ? { canonicalIssue: row.canonical_issue as SitePageObservation['canonicalIssue'] } : {}),
            ...(row.title ? { title: String(row.title) } : {}),
            ...(row.meta_description ? { metaDescription: String(row.meta_description) } : {}),
            h1s: (row.h1s ?? []) as string[],
            ...(Array.isArray(row.h2s) ? { h2s: row.h2s.map(String) } : {}),
            ...(Array.isArray(row.h3s) ? { h3s: row.h3s.map(String) } : {}),
            ...(Array.isArray(row.x_robots_directives) ? { xRobotsDirectives: row.x_robots_directives.map(String) } : {}),
            ...(typeof row.image_count === 'number' ? { imageCount: row.image_count } : {}),
            ...(typeof row.images_missing_alt === 'number' ? { imagesMissingAlt: row.images_missing_alt } : {}),
            ...(typeof row.meta_description_length === 'number' ? {
                metaDescriptionLength: row.meta_description_length,
                brokenInternalLinks: linkCheck?.broken ?? [],
                brokenInternalLinkCount: linkCheck?.brokenCount ?? 0,
                internalLinkCheckComplete: typeof row.outbound_internal_links === 'number'
                    && (linkCheck?.checkedOccurrences ?? 0) >= row.outbound_internal_links,
            } : {}),
            ...(row.word_count !== null && row.word_count !== undefined ? { wordCount: Number(row.word_count) } : {}),
            inboundInternalLinks: inbound.get(normalizedUrl) ?? 0,
            outboundInternalLinks: Number(row.outbound_internal_links ?? 0),
            limitationFlags: (row.limitation_flags ?? []) as string[],
        };
    });
}

export async function loadRunLinks(admin: SupabaseClient, organizationId: string, clientId: string, runId: string) {
    const links: Array<Record<string, unknown>> = [];
    const pageSize = 1000;
    for (let offset = 0; offset < 5000; offset += pageSize) {
        const { data, error } = await admin.from('site_link_observations')
            .select('source_snapshot_id,destination_page_id,destination_raw_url,destination_normalized_url,anchor_text,occurrence_count')
            .eq('organization_id', organizationId).eq('client_id', clientId).eq('run_id', runId)
            .order('id').range(offset, offset + pageSize - 1);
        if (error) throw error;
        links.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
    }
    return links;
}

export async function getSiteInventoryExportLinks(admin: SupabaseClient, organizationId: string, clientId: string, runId: string) {
    const links: CsvLinkObservation[] = [];
    const pageSize = 1000;
    const cap = 50_000;
    for (let offset = 0; offset < cap; offset += pageSize) {
        const lastPage = offset + pageSize === cap;
        const { data, error, count } = await admin.from('site_link_observations')
            .select('source_snapshot_id,destination_page_id,destination_raw_url,destination_normalized_url,anchor_text,nofollow,occurrence_count',
                lastPage ? { count: 'exact' } : undefined)
            .eq('organization_id', organizationId).eq('client_id', clientId).eq('run_id', runId)
            .order('id').range(offset, offset + pageSize - 1);
        if (error) throw error;
        links.push(...(data ?? []));
        if (lastPage || !data || data.length < pageSize) return { links, capped: count !== null && count > cap };
    }
    return { links, capped: false };
}

export async function getSiteInventory(
    admin: SupabaseClient,
    organizationId: string,
    clientId: string,
    { forExport = false } = {},
): Promise<SiteInventoryPayload> {
    const { data: runRows, error: runsError } = await admin.from('site_crawl_runs').select('*')
        .eq('organization_id', organizationId).eq('client_id', clientId).order('created_at', { ascending: false }).limit(10);
    if (runsError) throw runsError;
    const recentRuns = runRows ?? [];
    let completedRow = recentRuns.find(row => row.status === 'completed');
    if (!completedRow) {
        const { data, error } = await admin.from('site_crawl_runs').select('*')
            .eq('organization_id', organizationId).eq('client_id', clientId).eq('status', 'completed')
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (error) throw error;
        completedRow = data ?? undefined;
    }
    const runIds = [...new Set([...recentRuns, ...(completedRow ? [completedRow] : [])].map(row => String(row.id)))];
    const excludedByRun = new Map<string, number>();
    if (!forExport && runIds.length > 0) {
        const { data: excludedRows, error: excludedError } = await admin.from('site_crawl_targets').select('run_id')
            .eq('organization_id', organizationId).eq('client_id', clientId).in('run_id', runIds)
            .eq('status', 'skipped').eq('terminal_classification', 'known_non_page_asset');
        if (excludedError) throw excludedError;
        for (const row of excludedRows ?? []) {
            const runId = String(row.run_id);
            excludedByRun.set(runId, (excludedByRun.get(runId) ?? 0) + 1);
        }
    }
    const runs = (runRows ?? []).map(row => rowToSiteCrawlRun(row, excludedByRun.get(String(row.id)) ?? 0));
    const activeRun = runs.find(run => ['queued', 'running', 'paused'].includes(run.status));
    const latestCompletedRun = completedRow
        ? rowToSiteCrawlRun(completedRow, excludedByRun.get(String(completedRow.id)) ?? 0)
        : undefined;
    // Keep showing the last finished crawl during a re-crawl; only a first crawl shows partial pages.
    const observedRun = latestCompletedRun ?? activeRun;
    if (!observedRun) {
        return {
            previousRuns: runs,
            pages: [],
            health: calculateCrawlHealth({
                status: 'queued',
                capped: false,
                observations: [],
            }),
        };
    }

    const [snapshotsResult, urlsResult, links] = await Promise.all([
        admin.from('site_page_snapshots').select('*').eq('organization_id', organizationId).eq('client_id', clientId).eq('run_id', observedRun.id).order('observed_at'),
        admin.from('site_page_urls').select('*').eq('organization_id', organizationId).eq('client_id', clientId),
        forExport ? [] : loadRunLinks(admin, organizationId, clientId, observedRun.id),
    ]);
    if (snapshotsResult.error || urlsResult.error) throw snapshotsResult.error ?? urlsResult.error;
    let pages = rowsToSitePageObservations({
        seedUrl: observedRun.seedUrl,
        snapshots: snapshotsResult.data ?? [],
        urls: urlsResult.data ?? [],
        links,
    });
    const pageIds = pages.map(page => page.pageId);
    if (!forExport && pageIds.length > 0) {
        const { data: historyRows, error: historyError } = await admin.from('site_page_snapshots')
            .select('id,site_page_id,observed_at,fetch_status,status_code,title')
            .eq('organization_id', organizationId).eq('client_id', clientId).in('site_page_id', pageIds)
            .order('observed_at', { ascending: false }).limit(5000);
        if (historyError) throw historyError;
        pages = pages.map(page => ({
            ...page,
            history: (historyRows ?? []).filter(row => row.site_page_id === page.pageId).map(row => ({
                snapshotId: row.id,
                observedAt: row.observed_at,
                fetchStatus: row.fetch_status,
                ...(row.status_code !== null ? { statusCode: row.status_code } : {}),
                ...(row.title ? { title: row.title } : {}),
            })),
        }));
    }
    const health = calculateCrawlHealth({
        status: observedRun.status,
        capped: observedRun.capReached,
        excludedAssetCount: observedRun.excludedAssetCount,
        assetExclusionCapReached: observedRun.assetExclusionCapReached,
        observations: pages.map(page => ({
            pageId: page.pageId,
            url: page.normalizedUrl,
            isHomepage: page.isHomepage,
            sources: page.discoverySources,
            fetchStatus: page.fetchStatus,
            statusCode: page.statusCode,
            contentType: page.contentType,
            redirectCount: page.redirectHops.length,
            robotsAllowed: page.robotsAllowed,
            noindex: page.robotsDirectives.includes('noindex'),
            canonicalIssue: page.canonicalIssue,
            title: page.title,
            h1Count: page.h1s.length,
            inboundInternalLinks: page.inboundInternalLinks,
        })),
    });
    return { ...(activeRun ? { activeRun } : {}), ...(latestCompletedRun ? { latestCompletedRun } : {}), previousRuns: runs, pages, health };
}
