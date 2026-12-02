import type { SiteCrawlRun } from '@/lib/types';

type CrawlStatus = Pick<SiteCrawlRun, 'status'>;

export function runLabel(activeRun: CrawlStatus | undefined, previousRuns: readonly CrawlStatus[]) {
    const run = activeRun ?? previousRuns[0];
    if (!run) return 'Run first crawl';
    if (run.status === 'queued') return 'Begin crawl';
    if (run.status === 'running' || run.status === 'paused') return 'Resume crawl';
    return 'Re-crawl';
}

export function completedCrawlLabel(keptEarlier: boolean) {
    return keptEarlier
        ? 'This crawl found far fewer pages than last time, so we kept the earlier results. Try Re-crawl again.'
        : 'Crawl finished.';
}
