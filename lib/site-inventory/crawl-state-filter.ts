import type { SitePageObservation } from '../types';

type FetchStatus = SitePageObservation['fetchStatus'];

export type CrawlStateFilter = 'all' | FetchStatus;

export function matchesCrawlStateFilter(fetchStatus: FetchStatus, filter: CrawlStateFilter): boolean {
    return filter === 'all' || fetchStatus === filter || (filter === 'failed' && fetchStatus === 'oversized');
}

export function fetchProblemReason(fetchStatus: FetchStatus): string | undefined {
    switch (fetchStatus) {
        case 'failed':
            return 'The crawler could not get a usable response from this page.';
        case 'oversized':
            return 'The page was too large for the crawler to read.';
        case 'blocked':
            return "The site's robots.txt asked crawlers not to fetch this page.";
        default:
            return undefined;
    }
}
