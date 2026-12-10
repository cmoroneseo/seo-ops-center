import { normalizeTrackerQuery } from '../search-reporting/tracker';

type ClientKeywordSeeds = {
    clientId: string;
    organizationId: string;
    profileKeywords: unknown;
    mapKeywords: readonly unknown[];
    existingKeys: readonly string[];
};

export type KeywordBackfillRow = {
    clientId: string;
    organizationId: string;
    keyword: string;
    normalizedKey: string;
    source: 'backfill';
};

export function planClientKeywordBackfill(clients: readonly ClientKeywordSeeds[]): KeywordBackfillRow[] {
    const rows: KeywordBackfillRow[] = [];
    for (const { clientId, organizationId, profileKeywords, mapKeywords, existingKeys } of clients) {
        const seen = new Set(existingKeys.map(normalizeTrackerQuery));
        for (const seeds of [profileKeywords, ...mapKeywords]) {
            if (!Array.isArray(seeds)) continue;
            for (const seed of seeds) {
                if (typeof seed !== 'string' || seed.includes('\0')) continue;
                const keyword = seed.trim().replace(/\s+/g, ' ');
                const normalizedKey = normalizeTrackerQuery(keyword);
                if (!normalizedKey || seen.has(normalizedKey) || [...normalizedKey].length > 500) continue;
                rows.push({ clientId, organizationId, keyword, normalizedKey, source: 'backfill' });
                seen.add(normalizedKey);
            }
        }
    }
    return rows;
}
