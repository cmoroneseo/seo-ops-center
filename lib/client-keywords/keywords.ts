import { normalizeTrackerQuery } from '../search-reporting/tracker';
import { normalizeSeedKeywords } from '../topical-map/seed-keywords';

export const KEYWORD_INTENTS = ['informational', 'commercial', 'transactional', 'navigational', 'local'] as const;
export const CLIENT_KEYWORD_SOURCES = ['manual', 'gsc', 'suggested', 'backfill', 'import'] as const;

export interface ClientKeywordFields {
    keyword: string;
    intent: typeof KEYWORD_INTENTS[number] | null;
    service: string | null;
    location: string | null;
    priority: number | null;
    source: typeof CLIENT_KEYWORD_SOURCES[number];
}

export interface ClientKeyword extends ClientKeywordFields {
    id: string;
    normalizedKey: string;
    active: boolean;
    tags: string[];
}

export function normalizeClientKeyword(value: string): string {
    return value.trim().replace(/\s+/g, ' ');
}

export function dedupeClientKeywords(values: readonly string[]): string[] {
    const distinct = new Map<string, string>();
    for (const value of values) {
        const key = normalizeTrackerQuery(value);
        if (key && !distinct.has(key)) distinct.set(key, normalizeClientKeyword(value));
    }
    return [...distinct.values()];
}

export async function resolveSeedKeywords(
    legacyKeywords: unknown,
    loadShared?: () => Promise<readonly ClientKeyword[]>,
): Promise<string[]> {
    if (!loadShared) return normalizeSeedKeywords(legacyKeywords);
    return sharedSeedKeywords(await loadShared());
}

export function sharedSeedKeywords(keywords: readonly ClientKeyword[]): string[] {
    return normalizeSeedKeywords(keywords.filter(row => row.active).map(row => row.keyword));
}

/** Only reconcile keywords shown to the user in the topical-map wizard. */
export function planSeedChanges(previous: readonly string[], selected: readonly string[]) {
    const previousKeys = new Set(previous.map(normalizeTrackerQuery));
    const selectedKeys = new Set(selected.map(normalizeTrackerQuery));
    return {
        add: dedupeClientKeywords(selected).filter(keyword => !previousKeys.has(normalizeTrackerQuery(keyword))),
        deactivate: [...previousKeys].filter(key => !selectedKeys.has(key)),
    };
}

export function semrushCsv(keywords: readonly ClientKeyword[]): string {
    const rows = keywords.filter(row => row.active).map(({ keyword }) => `"${keyword.replace(/"/g, '""')}"`);
    return ['keyword', ...rows, ''].join('\r\n');
}
