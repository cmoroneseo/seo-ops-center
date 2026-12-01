import type { SitePageObservation } from '../types';
import { checkSitePages, hasHtmlEvidence, noindexSources } from './page-checks';
import { isUrlInSiteScope, normalizeSiteUrl, type SiteScope } from './url';

export const HIGH_IMPRESSION_SHARE = 0.2;
export const MIN_HIGH_IMPRESSIONS = 100;
export const SEARCH_JOIN_LIST_LIMIT = 25;

export interface PageTraffic {
    page: string;
    clicks: number;
    impressions: number;
}

interface SearchJoinRow {
    url: string;
    clicks: number;
    impressions: number;
    problems: string[];
}

interface SearchJoinList {
    rows: SearchJoinRow[];
    more: number;
}

interface SearchJoinResults {
    technical: SearchJoinList;
    metadata: SearchJoinList;
    broken: SearchJoinList;
    notChecked: number;
    notCrawled: number;
    matched: number;
}

type SearchJoinState = { status: 'not_connected' | 'no_data' | 'no_crawl' } | ({ status: 'ready' } & SearchJoinResults);

export type SiteSearchJoinPayload = SearchJoinState & {
    windowEnd: string;
    crawlDate?: string;
    daysWithData?: number;
};

// Use the crawler's normalization for URL parsing. Only relax the origin and
// trailing slash for fallback matching within the crawler's existing host scope.
function variantKey(url: string) {
    const { pathname, search } = new URL(url);
    return pathname.replace(/\/+$/, '') + search;
}

function byTraffic(a: SearchJoinRow, b: SearchJoinRow) {
    return b.clicks - a.clicks || b.impressions - a.impressions || a.url.localeCompare(b.url);
}

function cap(rows: SearchJoinRow[]): SearchJoinList {
    return { rows: rows.sort(byTraffic).slice(0, SEARCH_JOIN_LIST_LIMIT), more: Math.max(0, rows.length - SEARCH_JOIN_LIST_LIMIT) };
}

export function joinSiteSearchTraffic(scope: SiteScope, pages: SitePageObservation[], facts: PageTraffic[]): SearchJoinResults {
    const exact = new Map<string, SitePageObservation>();
    for (const page of pages) {
        if (isUrlInSiteScope(page.normalizedUrl, scope)) exact.set(normalizeSiteUrl(page.normalizedUrl), page);
    }
    const variants = new Map<string, SitePageObservation | null>();
    for (const [url, page] of exact) {
        const key = variantKey(url);
        variants.set(key, variants.has(key) ? null : page);
    }

    const missing = new Set<string>();
    const totals = new Map<SitePageObservation, SearchJoinRow>();
    for (const fact of facts) {
        if (!isUrlInSiteScope(fact.page, scope)) continue;
        const url = normalizeSiteUrl(fact.page);
        const key = variantKey(url);
        const page = exact.get(url) ?? variants.get(key);
        if (!page) {
            if (fact.clicks > 0 || fact.impressions > 0) missing.add(key);
            continue;
        }
        const total = totals.get(page) ?? { url: page.normalizedUrl, clicks: 0, impressions: 0, problems: [] };
        total.clicks += fact.clicks;
        total.impressions += fact.impressions;
        totals.set(page, total);
    }

    const ranked = [...totals].sort(([, a], [, b]) => b.impressions - a.impressions || byTraffic(a, b));
    const highImpression = new Set(ranked.slice(0, Math.ceil(ranked.length * HIGH_IMPRESSION_SHARE))
        .filter(([, row]) => row.impressions >= MIN_HIGH_IMPRESSIONS).map(([page]) => page));
    const { byPage } = checkSitePages([...totals.keys()]);
    const technical: SearchJoinRow[] = [];
    const metadata: SearchJoinRow[] = [];
    const broken: SearchJoinRow[] = [];
    let matched = 0;
    let notChecked = 0;
    for (const [page, row] of totals) {
        if (row.clicks <= 0 && row.impressions <= 0) continue;
        matched++;
        const status = page.statusCode;
        const fetchProblem = status !== undefined && (status < 200 || status >= 300)
            ? `Page returned HTTP ${status}`
            : page.fetchStatus === 'failed' ? 'The crawler could not load the page' : undefined;
        const isBroken = page.fetchStatus === 'failed' || (status !== undefined && status >= 400 && status <= 599);
        if (isBroken && fetchProblem) broken.push({ ...row, problems: [fetchProblem] });

        const checks = byPage.get(page.snapshotId) ?? [];
        const html = hasHtmlEvidence(page);
        const missingTitle = checks.some(check => check.id === 'missing_title' && check.status === 'issue');
        const canonicalProblem = page.canonicalIssue === 'missing' || (html && !page.canonicalUrl && !page.canonicalIssue)
            ? 'Missing canonical URL'
            : page.canonicalUrl && page.canonicalUrl !== (page.finalUrl ?? page.normalizedUrl)
                ? 'Canonical URL points to another address' : undefined;
        let unchecked = status === undefined && !isBroken;
        if (row.clicks > 0) {
            const technicalChecks = checks.filter(check => check.id === 'missing_title' || check.id === 'missing_h1'
                || check.id === 'redirect_chain' || check.id === 'broken_links');
            const noindex = noindexSources(page).length > 0;
            const problems = [
                fetchProblem, noindex ? 'Page has a noindex instruction' : undefined, canonicalProblem,
                ...technicalChecks.filter(check => check.status === 'issue').map(check => check.title),
            ].filter((problem): problem is string => Boolean(problem));
            if (problems.length) technical.push({ ...row, problems });
            unchecked ||= technicalChecks.some(check => check.status === 'not_checked')
                || (!noindex && (!html || page.xRobotsDirectives === undefined))
                || (!canonicalProblem && !html && !page.canonicalUrl);
        }
        if (highImpression.has(page)) {
            if (html) {
                const problems = [
                    ...(missingTitle ? ['Missing page title'] : []),
                    ...(page.metaDescriptionLength === 0 || page.metaDescription?.trim() === '' ? ['Missing meta description'] : []),
                ];
                if (problems.length) metadata.push({ ...row, problems });
            } else {
                unchecked = true;
            }
        }
        if (unchecked) notChecked++;
    }

    return { technical: cap(technical), metadata: cap(metadata), broken: cap(broken), notChecked, notCrawled: missing.size, matched };
}

export function searchJoinMessage(state: SearchJoinState): string | undefined {
    switch (state.status) {
        case 'not_connected': return 'Connect Search Console for this client to see which problem pages get search traffic.';
        case 'no_data': return 'Search Console is connected, but there is no traffic data for the last 28 days yet.';
        case 'no_crawl': return 'Run a site crawl to compare page problems with Search Console traffic.';
        case 'ready':
            if (state.technical.rows.length || state.metadata.rows.length || state.broken.rows.length || state.notChecked) return;
            return state.matched
                ? 'No pages with search traffic have problems in this crawl.'
                : 'No crawled pages had Search Console traffic in this window.';
    }
}
