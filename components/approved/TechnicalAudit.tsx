'use client';
import type { CSSProperties, ReactNode } from 'react';
import type { SiteCrawlRun, SiteInventoryPayload } from '@/lib/types';

/** Plain-English reason a crawl stopped, for the audit page. */
export function crawlFailureMessage(run: Pick<SiteCrawlRun, 'errorSummary'>): string {
    const summary = run.errorSummary?.trim() ?? '';
    if (/robots\.txt/i.test(summary))
        return "The last crawl stopped because it couldn't read the website's robots.txt file, which tells crawlers which pages they may visit. Check that the website is online, then run the crawl again.";
    return 'The last crawl stopped before it finished.' + (summary ? ' ' + summary : '');
}

export function crawlProgressLabel(run: Pick<SiteCrawlRun, 'processedCount'>): string {
    const n = run.processedCount;
    return 'Crawling… ' + n + (n === 1 ? ' page checked' : ' pages checked');
}

type EmptyProps = {
    inventory: SiteInventoryPayload;
    startError?: string;
    action?: ReactNode;
};

/** Shown until the client's first crawl finishes. */
export function AuditEmptyState({ inventory, startError, action }: EmptyProps) {
    const active = inventory.activeRun;
    const last = inventory.previousRuns[0];
    const failed = !active && last?.status === 'failed' ? last : undefined;
    return (
        <article className="auditStart" aria-live="polite">
            {active ? (
                <>
                    <h2 role="status">{crawlProgressLabel(active)}</h2>
                    <p className="foot">
                        This usually takes a few minutes. Results appear here when the crawl finishes.
                    </p>
                </>
            ) : (
                <>
                    <h2>{failed ? "The last crawl didn't finish" : 'No crawl has run yet'}</h2>
                    {failed && (
                        <p className="foot" role="alert">
                            {crawlFailureMessage(failed)}
                        </p>
                    )}
                    {startError && (
                        <p className="foot" role="alert">
                            {startError}
                        </p>
                    )}
                    <p className="foot">
                        A crawl checks up to 200 pages of this website for technical issues such as broken
                        pages, missing titles, and pages search engines are told not to list.
                    </p>
                </>
            )}
            {!active && action}
        </article>
    );
}

export function AuditScore({
    health,
}: {
    health: SiteInventoryPayload['health'];
}) {
    return (
        <>
            <div className="gauge" style={{ '--score': (health.score ?? 0) + '%' } as CSSProperties}>
                <div>
                    <b>{health.score ?? '—'}</b>
                    <small>out of 100</small>
                </div>
            </div>
            <p className="foot">
                {health.score == null
                    ? 'No score for this crawl'
                    : health.provisional
                      ? 'Provisional score'
                      : 'Latest retained crawl'}
            </p>
        </>
    );
}

export function AuditRunButton({
    again,
    disabled,
    onClick,
}: {
    again: boolean;
    disabled: boolean;
    onClick: () => void;
}) {
    return (
        <button type="button" className="action primary" disabled={disabled} onClick={onClick}>
            {again ? 'Run crawl again' : 'Run crawl'}
        </button>
    );
}

/** Status line above finished results: a re-crawl in progress, a failed re-crawl, or a start error. */
export function AuditCrawlStatus({
    inventory,
    startError,
    action,
}: {
    inventory: SiteInventoryPayload;
    startError?: string;
    action?: ReactNode;
}) {
    const active = inventory.activeRun;
    const last = inventory.previousRuns[0];
    const failed = !active && last?.status === 'failed' ? last : undefined;
    if (!active && !failed && !startError && !action) return null;
    return (
        <div className="auditCrawl">
            {active && <p role="status">{crawlProgressLabel(active)} The results below are from the last finished crawl.</p>}
            {failed && (
                <p role="alert">
                    {crawlFailureMessage(failed)} The results below are from the last finished crawl.
                </p>
            )}
            {startError && <p role="alert">{startError}</p>}
            {action && <span className="push">{action}</span>}
        </div>
    );
}
