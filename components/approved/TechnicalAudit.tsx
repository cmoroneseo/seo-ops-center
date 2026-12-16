'use client';
import type { CSSProperties, ReactNode } from 'react';
import type { SiteCrawlRun, SiteInventoryPayload } from '@/lib/types';

const ROBOTS_FAILURE = "The last crawl stopped because it couldn't read the website's robots.txt file, which tells crawlers which pages they may visit. Check that the website is online, then run the crawl again.";

/** Plain-English reason a crawl stopped, plus the original note when it is more technical. */
export function crawlFailureCopy(summary: string | undefined): { explanation: string; detail: string } {
    const raw = summary?.trim() ?? '';
    const explanation = plainCrawlFailure(raw);
    return { explanation, detail: raw && raw !== explanation ? raw : '' };
}

function plainCrawlFailure(raw: string): string {
    if (!raw) return 'The last crawl stopped before it finished.';
    if (/robots\.txt/i.test(raw)) return ROBOTS_FAILURE;
    if (/timed out|timeout/i.test(raw))
        return 'The website took too long to respond, so the crawl stopped. Check that the site is online, then run the crawl again.';
    if (/size limit|too large/i.test(raw))
        return 'A page was too large to read, so the crawl stopped. Run the crawl again.';
    if (/sitemap/i.test(raw))
        return /could not be read/i.test(raw)
            ? raw
            : "The website's sitemap could not be read, so the crawl stopped before it finished. Run the crawl again.";
    if (/public address|did not resolve|remote address/i.test(raw))
        return 'The website address could not be confirmed, so the crawl stopped. Check the address, then run the crawl again.';
    if (/redirect/i.test(raw))
        return 'The website sent the crawl through too many redirects, or away from the site, so it stopped. Check the address, then run the crawl again.';
    if (/site scope/i.test(raw))
        return 'The crawl left this website, so it stopped. Check the website address, then run the crawl again.';
    if (/lease expired/i.test(raw))
        return 'The crawl was interrupted before it finished. Run it again.';
    if (/could not be stored/i.test(raw))
        return 'The crawl stopped before all of its notes could be saved. Run it again.';
    if (/\bHTTP\s+\d{3}\b|server error|ENOTFOUND|ECONN|EAI_AGAIN|fetch failed|getaddrinfo|certificate|ETIMEDOUT/i.test(raw))
        return 'The website could not be reached, so the crawl stopped. Check that it is online, then run the crawl again.';
    return 'The last crawl stopped before it finished.';
}

/** Plain-English reason a crawl stopped, for the audit page. */
export function crawlFailureMessage(run: Pick<SiteCrawlRun, 'errorSummary'>): string {
    return crawlFailureCopy(run.errorSummary).explanation;
}

function CrawlFailure({ run, className, trailing }: {
    run: Pick<SiteCrawlRun, 'errorSummary'>;
    className?: string;
    trailing?: string;
}) {
    const { explanation, detail } = crawlFailureCopy(run.errorSummary);
    return (
        <>
            <p className={className} role="alert">
                {explanation}{trailing ? ' ' + trailing : ''}
            </p>
            {detail ? (
                <details>
                    <summary>Technical detail</summary>
                    <p className={className}>{detail}</p>
                </details>
            ) : null}
        </>
    );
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
                    {failed && <CrawlFailure run={failed} className="foot" />}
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
                <div>
                    <CrawlFailure run={failed} trailing="The results below are from the last finished crawl." />
                </div>
            )}
            {startError && <p role="alert">{startError}</p>}
            {action && <span className="push">{action}</span>}
        </div>
    );
}
