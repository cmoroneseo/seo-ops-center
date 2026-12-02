import type { SiteCrawlRun } from '@/lib/types';

export const ACTIVE_SITE_CRAWL_STATUSES = ['queued', 'running', 'paused'] as const;
export const SITE_CRAWL_STALE_MS = 180_000;

export function isSiteCrawlActive(status: SiteCrawlRun['status']) {
    return ACTIVE_SITE_CRAWL_STATUSES.some(active => active === status);
}

export function siteCrawlPollAction(run: SiteCrawlRun | undefined, visible: boolean, now: number, lastKickAt = -Infinity) {
    if (!visible || !run || !isSiteCrawlActive(run.status)) return 'stop';
    const progressAt = Date.parse(run.lastProgressAt ?? run.updatedAt);
    return now - progressAt > SITE_CRAWL_STALE_MS && now - lastKickAt >= SITE_CRAWL_STALE_MS ? 'kick' : 'poll';
}
