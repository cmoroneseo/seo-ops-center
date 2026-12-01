import type { SitePageObservation } from '../types';

const checks = [
    ['missing_title', 'Missing page title', 'A page title helps people and search engines understand what the page covers.', 'fix'],
    ['duplicate_title', 'Duplicate page titles', 'Distinct titles help people tell pages apart in search results.', 'review'],
    ['missing_h1', 'Missing main heading', 'A clear main heading helps readers understand what the page is about.', 'fix'],
    ['multiple_h1', 'Multiple main headings', 'Review whether the headings make the main topic easy to identify.', 'review'],
    ['missing_description', 'Missing meta description', 'A description gives search engines a possible summary to show in search results.', 'review'],
    ['description_length', 'Very short or long meta descriptions', 'Under 70 or over 160 characters is a prompt to review. Search engines can show different lengths.', 'review'],
    ['noindex', 'Noindex instructions found', 'Noindex asks search engines to leave a page out of search results. Check whether that is intentional.', 'review'],
    ['missing_alt', 'Images missing alt text', 'Alt text describes informative images for people using screen readers.', 'fix'],
    ['broken_links', 'Broken internal links', 'Links to pages that fail to load can interrupt visitors and make the site harder to navigate.', 'fix'],
    ['redirect_chain', 'Redirect chains', 'Multiple redirects add steps before visitors reach their destination.', 'review'],
] as const;

const checkMetadata = new Map(checks.map(([id, title, helperText, severity]) => [id, { title, helperText, severity }]));

type CheckId = typeof checks[number][0];
type CheckStatus = 'issue' | 'pass' | 'not_checked';

interface PageCheck {
    id: CheckId;
    title: string;
    helperText: string;
    severity: 'fix' | 'review';
    status: CheckStatus;
    details?: string[];
}

export function hasHtmlEvidence(page: SitePageObservation) {
    return page.metaDescriptionLength !== undefined
        && (page.fetchStatus === 'success' || page.fetchStatus === 'js_unresolved')
        && page.statusCode !== undefined && page.statusCode >= 200 && page.statusCode < 300
        && (page.contentType === 'text/html' || page.contentType === 'application/xhtml+xml');
}

export function redirectPath(page: SitePageObservation) {
    const path = [page.requestedUrl, ...page.redirectHops];
    if (page.redirectHops.length && page.finalUrl && page.finalUrl !== path.at(-1)) path.push(page.finalUrl);
    return path;
}

export function noindexSources(page: SitePageObservation) {
    const noindex = /^(?:noindex|none)$/i;
    return [...new Set([
        ...(page.robotsDirectives.some(value => noindex.test(value)) ? ['Meta robots'] : []),
        ...(page.xRobotsDirectives ?? []).flatMap(value => {
            const [agent, directive] = value.split(': ');
            if (directive && noindex.test(directive)) return [`X-Robots-Tag (${agent})`];
            return noindex.test(value) ? ['X-Robots-Tag'] : [];
        }),
    ])];
}

function indexable(page: SitePageObservation) {
    return hasHtmlEvidence(page) && page.xRobotsDirectives !== undefined && page.robotsAllowed !== false
        && !page.redirectHops.length && noindexSources(page).length === 0
        && (!page.canonicalUrl || page.canonicalUrl === (page.finalUrl ?? page.normalizedUrl));
}

export function checkSitePages(pages: SitePageObservation[]) {
    const titles = new Map<string, Set<string>>();
    const titleKey = (page: SitePageObservation) => page.title?.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
    for (const page of pages) {
        const key = titleKey(page);
        if (!key || !indexable(page)) continue;
        const urls = titles.get(key) ?? new Set<string>();
        urls.add(page.normalizedUrl);
        titles.set(key, urls);
    }

    const byPage = new Map<string, PageCheck[]>();
    for (const page of pages) {
        const html = hasHtmlEvidence(page);
        const length = page.metaDescriptionLength;
        const key = titleKey(page);
        const duplicates = key && indexable(page) ? [...(titles.get(key) ?? [])].filter(url => url !== page.normalizedUrl) : [];
        const sources = noindexSources(page);
        const result = (id: CheckId, found: boolean | undefined, details?: string[]): PageCheck => ({
            id,
            ...checkMetadata.get(id)!,
            status: found === undefined ? 'not_checked' : found ? 'issue' : 'pass',
            ...(found && details?.length ? { details } : {}),
        });
        byPage.set(page.snapshotId, [
            result('missing_title', html ? !key : undefined),
            result('duplicate_title', key && indexable(page) ? duplicates.length > 0 : undefined, duplicates),
            result('missing_h1', html ? page.h1s.length === 0 : undefined),
            result('multiple_h1', html ? page.h1s.length > 1 : undefined),
            result('missing_description', html && length !== undefined ? length === 0 : undefined),
            result('description_length', html && length !== undefined && length > 0 ? length < 70 || length > 160 : undefined),
            result('noindex', html && page.xRobotsDirectives !== undefined ? sources.length > 0 : undefined, sources),
            result('missing_alt', html && page.imagesMissingAlt !== undefined ? page.imagesMissingAlt > 0 : undefined),
            result('broken_links', html && page.brokenInternalLinkCount ? true : html && page.internalLinkCheckComplete ? false : undefined),
            result('redirect_chain', page.redirectHops.length > 1 ? true : page.statusCode !== undefined ? false : undefined, redirectPath(page)),
        ]);
    }

    const summary = checks.map(([id, title, helperText, severity], index) => {
        const affectedPages = pages.flatMap(page => {
            const check = byPage.get(page.snapshotId)?.[index];
            return check?.status === 'issue' ? [{ url: page.normalizedUrl, details: check.details }] : [];
        });
        const checked = pages.filter(page => byPage.get(page.snapshotId)?.[index]?.status !== 'not_checked').length;
        return {
            id, title, helperText, severity, affectedPages, checked, unchecked: pages.length - checked,
            status: (affectedPages.length ? 'issue' : checked ? 'pass' : 'not_checked') as CheckStatus,
        };
    });

    return { byPage, summary };
}
