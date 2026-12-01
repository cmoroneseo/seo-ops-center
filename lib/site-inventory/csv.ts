import type { SitePageObservation } from '../types';
import { checkSitePages } from './page-checks';

type CsvValue = string | number | readonly string[] | null | undefined;

const notChecked = 'Not checked';

export function csvCell(value: CsvValue): string {
    if (value == null) return '';
    if (typeof value === 'number') return String(value);
    let text = typeof value === 'string' ? value : value.join(' | ');
    const trimmed = text.trimStart();
    const leadingWhitespace = text.slice(0, text.length - trimmed.length);
    if (/^[=+@-]/.test(trimmed) || leadingWhitespace.includes('\t') || leadingWhitespace.includes('\r')) {
        text = "'" + text;
    }
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvLine(row: readonly CsvValue[]): string {
    return row.map(csvCell).join(',') + '\r\n';
}

export function buildCsv(headers: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
    return '\uFEFF' + csvLine(headers) + rows.map(csvLine).join('');
}

export const csvReports = {
    titles: 'Titles',
    'meta-descriptions': 'Meta descriptions',
    headings: 'Headings',
    canonicals: 'Canonicals',
    'internal-links': 'Internal links',
    'status-codes': 'Status codes',
    images: 'Images',
} as const;

export type CsvReportId = keyof typeof csvReports;

export interface CsvLinkObservation {
    source_snapshot_id: string;
    destination_page_id: string | null;
    destination_raw_url: string;
    destination_normalized_url: string;
    anchor_text: string;
    nofollow: boolean;
    occurrence_count: number;
}

const fetchResults: Record<SitePageObservation['fetchStatus'], string> = {
    success: 'Success',
    failed: 'Failed',
    blocked: 'Blocked',
    unsupported: 'Unsupported content',
    oversized: 'Response too large',
    js_unresolved: 'JavaScript may be required',
};

function canonicalStatus(page: SitePageObservation) {
    switch (page.canonicalIssue) {
        case 'missing': return 'Missing';
        case 'malformed': return 'Malformed';
        case 'off_scope': return 'Points outside this site';
        case 'conflicting': return 'Conflicting canonicals';
        case 'cycle': return 'Canonical cycle';
        case 'target_failed': return 'Canonical target failed';
        case 'target_redirect': return 'Canonical target redirects';
        default:
            if (!page.canonicalUrl) return notChecked;
            return page.canonicalUrl === (page.finalUrl ?? page.normalizedUrl) ? 'Matches this page' : 'Points elsewhere';
    }
}

export function* internalLinksCsvChunks(pages: SitePageObservation[], links: readonly CsvLinkObservation[], capped: boolean) {
    const bySnapshot = new Map(pages.map(page => [page.snapshotId, page]));
    const byRequestedUrl = new Map(pages.map(page => [page.requestedUrl, page]));
    const byPage = new Map(pages.map(page => [page.pageId, page]));
    yield '\uFEFF' + csvLine(['Source URL', 'Destination URL', 'Anchor text', 'Link relationship', 'Times linked', 'Destination status code']);
    for (const link of links) {
        const source = bySnapshot.get(link.source_snapshot_id);
        const destination = byRequestedUrl.get(link.destination_normalized_url)
            ?? (link.destination_page_id ? byPage.get(link.destination_page_id) : undefined);
        yield csvLine([source?.finalUrl ?? source?.requestedUrl ?? notChecked, link.destination_raw_url,
            link.anchor_text, link.nofollow ? 'Nofollow' : 'Followed', link.occurrence_count,
            destination ? destination.statusCode ?? notChecked : 'Not crawled']);
    }
    if (capped) yield csvLine(['Export cut off at 50,000 links', '', '', '', '', '']);
}

const reportBuilders = {
    titles(pages) {
        const { byPage } = checkSitePages(pages);
        return buildCsv(['URL', 'Status code', 'Title', 'Title length', 'Duplicate title'], pages.map(page => {
            const duplicate = byPage.get(page.snapshotId)?.find(check => check.id === 'duplicate_title')?.status;
            return [page.normalizedUrl, page.statusCode ?? notChecked, page.title ?? notChecked,
                page.title?.length ?? notChecked, duplicate === 'issue' ? 'Yes' : duplicate === 'pass' ? 'No' : notChecked];
        }));
    },
    'meta-descriptions'(pages) {
        return buildCsv(['URL', 'Description', 'Length', 'Missing'], pages.map(page => [
            page.normalizedUrl, page.metaDescription ?? notChecked, page.metaDescriptionLength ?? notChecked,
            page.metaDescriptionLength === undefined ? notChecked : page.metaDescriptionLength === 0 ? 'Yes' : 'No',
        ]));
    },
    headings(pages) {
        return buildCsv(['URL', 'H1s', 'H2s', 'H3s', 'H1 count'], pages.map(page => {
            // Failed fetches also receive the database's empty H1 array.
            const h1s = page.fetchStatus === 'success' || page.fetchStatus === 'js_unresolved' ? page.h1s : undefined;
            return [page.normalizedUrl, h1s ?? notChecked, page.h2s ?? notChecked, page.h3s ?? notChecked, h1s?.length ?? notChecked];
        }));
    },
    canonicals(pages) {
        return buildCsv(['URL', 'Canonical URL', 'Canonical status'], pages.map(page => [
            page.normalizedUrl, page.canonicalUrl ?? notChecked, canonicalStatus(page),
        ]));
    },
    'internal-links'(pages, links, capped) {
        return Array.from(internalLinksCsvChunks(pages, links, capped)).join('');
    },
    'status-codes'(pages) {
        return buildCsv(['URL', 'Requested URL', 'Final URL', 'Status code', 'Fetch result', 'Redirect hops', 'Content type'], pages.map(page => [
            page.normalizedUrl, page.requestedUrl, page.finalUrl ?? notChecked, page.statusCode ?? notChecked,
            fetchResults[page.fetchStatus], page.redirectHops.length || page.statusCode !== undefined ? page.redirectHops : notChecked,
            page.contentType ?? notChecked,
        ]));
    },
    images(pages) {
        return buildCsv(['URL', 'Images found', 'Images missing alt text'], pages.map(page => [
            page.normalizedUrl, page.imageCount ?? notChecked, page.imagesMissingAlt ?? notChecked,
        ]));
    },
} satisfies Record<CsvReportId, (pages: SitePageObservation[], links: readonly CsvLinkObservation[], capped: boolean) => string>;

export function buildReportCsv(
    report: CsvReportId,
    pages: SitePageObservation[],
    links: readonly CsvLinkObservation[] = [],
    capped = false,
): string {
    return reportBuilders[report](pages, links, capped);
}
