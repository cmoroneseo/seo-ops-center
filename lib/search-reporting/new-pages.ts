import { dateOffset } from '../gsc/history';
import { newPagesConfig as config } from './new-pages-config';
import { normalizeResultUrl } from './result-url';
import { eachDate, normalizeTrackedUrl, pageKeyOnDomain } from './tracked-pages';

export interface NewPageDay {
    id: string;
    date: string;
    isIncomplete: boolean;
    pageLimited: boolean;
}

export interface NewPageFact {
    dayId: string;
    page: string | null;
    impressions: number;
    clicks: number;
}

/** One property's web days and page-grain facts. Dates are ISO Pacific calendar days. */
export interface NewPagesInput {
    domain: string;
    today: string;
    days: readonly NewPageDay[];
    facts: readonly NewPageFact[];
    trackedKeys: readonly string[];
    productPathPrefix?: string;
}

export interface NewPageRow {
    pageKey: string;
    url: string;
    firstSeen: string;
    impressions: number;
    clicks: number;
    alreadyTracked: boolean;
}

type Unavailable = {
    status: 'unavailable';
    reason: 'no_property' | 'no_domain' | 'no_history' | 'short_history' | 'stale' | 'gappy' | 'page_limited' | 'read_failed';
};

interface HistoryWindow {
    historyStart: string;
    windowStart: string;
    dataThrough: string;
}

export interface NewPageGroup {
    totalMatching: number;
    capped: boolean;
    rows: NewPageRow[];
}

export type NewPagesResult = Unavailable | { status: 'skipped'; reason: 'inactive_client' } | (HistoryWindow & NewPageGroup & {
    status: 'ok';
    products: NewPageGroup;
});

export type NewPagesPayload = { enabled: false } | ({ enabled: true } & NewPagesResult);

/** Also used by the loader to reject unreliable history before reading the catalog. */
export function checkNewPageHistory(days: readonly NewPageDay[], today: string): Unavailable | (HistoryWindow & { status: 'ok' }) {
    const finalDates = new Set(days.filter(day => !day.isIncomplete).map(day => day.date));
    const dataThrough = [...finalDates].sort().at(-1);
    if (!dataThrough) return { status: 'unavailable', reason: 'no_history' };
    if (dataThrough < dateOffset(today, -config.staleAfterDays)) return { status: 'unavailable', reason: 'stale' };
    if (days.some(day => day.date <= dataThrough && day.pageLimited)) return { status: 'unavailable', reason: 'page_limited' };

    const windowStart = dateOffset(dataThrough, 1 - config.detectionWindowDays);
    if ([...finalDates].filter(date => date < windowStart).length < config.minPriorHistoryDays) {
        return { status: 'unavailable', reason: 'short_history' };
    }
    const historyStart = days.reduce((start, day) => day.date < start ? day.date : start, dataThrough);
    const span = eachDate(historyStart, dataThrough);
    if ((span.length - finalDates.size) / span.length > config.maxMissingDayShare) {
        return { status: 'unavailable', reason: 'gappy' };
    }
    let gap = 0;
    for (const date of span) {
        gap = finalDates.has(date) ? 0 : gap + 1;
        if (gap > config.maxConsecutiveMissingDays) return { status: 'unavailable', reason: 'gappy' };
    }
    return { status: 'ok', historyStart, windowStart, dataThrough };
}

function pagePath(key: string): string {
    return key.slice(key.indexOf('/'));
}

function isNoise(raw: string, key: string): boolean {
    const path = pagePath(key);
    return (raw.includes('?') && new URL(raw).searchParams.has('s'))
        || /\/(?:page\/\d+|feed)$/.test(path)
        || /^\/(?:search|cart|checkout|my-account|account|wp-admin|wp-json|wp-login(?:\.php)?|xmlrpc(?:\.php)?|wp-content\/uploads)(?:\/|$)/.test(path)
        || /\.(?:pdf|jpe?g|png|webp|gif|xml)$/.test(path);
}

function sortedGroup(matches: NewPageRow[]): NewPageGroup {
    matches.sort((a, b) => b.firstSeen.localeCompare(a.firstSeen) || (a.pageKey < b.pageKey ? -1 : 1));
    return {
        totalMatching: matches.length,
        capped: matches.length > config.maxListRows,
        rows: matches.slice(0, config.maxListRows),
    };
}

export function detectNewPages(input: NewPagesInput): NewPagesResult {
    const history = checkNewPageHistory(input.days, input.today);
    if (history.status !== 'ok') return history;
    const dates = new Map(input.days.filter(day => !day.isIncomplete).map(day => [day.id, day.date]));
    const tracked = new Set(input.trackedKeys.map(normalizeTrackedUrl));
    const pages = new Map<string, { firstSeen: string; impressions: number; clicks: number }>();
    // A zero-impression row cannot establish firstSeen. Defer its clicks until
    // firstSeen is known, even if the input is in reverse chronological order.
    const deferred: { key: string; date: string; clicks: number }[] = [];
    for (const fact of input.facts) {
        const date = dates.get(fact.dayId);
        if (!date) continue;
        const key = normalizeResultUrl(fact.page);
        if (!key || !fact.page || !pageKeyOnDomain(key, input.domain) || isNoise(fact.page, key)) continue;
        if (fact.impressions <= 0) {
            if (fact.clicks > 0) deferred.push({ key, date, clicks: fact.clicks });
            continue;
        }
        const page = pages.get(key) ?? { firstSeen: date, impressions: 0, clicks: 0 };
        if (date < page.firstSeen) page.firstSeen = date;
        page.impressions += fact.impressions;
        page.clicks += fact.clicks;
        pages.set(key, page);
    }
    for (const { key, date, clicks } of deferred) {
        const page = pages.get(key);
        if (page && date >= page.firstSeen) page.clicks += clicks;
    }

    const productPathPrefix = (input.productPathPrefix ?? config.productPathPrefix).toLowerCase();
    const otherPages: NewPageRow[] = [];
    const products: NewPageRow[] = [];
    for (const [pageKey, page] of pages) {
        if (page.firstSeen < history.windowStart || page.impressions < config.minImpressions) continue;
        const group = pagePath(pageKey).startsWith(productPathPrefix) ? products : otherPages;
        group.push({ pageKey, url: 'https://' + pageKey, ...page, alreadyTracked: tracked.has(pageKey) });
    }
    return { ...history, ...sortedGroup(otherPages), products: sortedGroup(products) };
}
