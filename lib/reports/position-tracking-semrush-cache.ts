// Vercel Runtime Cache persists per region across instances and deployments and supports explicit TTLs.
// Next.js 15 'use cache' is per-instance in memory and does not support 'use cache: remote'.
import { createHash } from 'node:crypto';
import type { getSemrushPositionPage } from './position-tracking-semrush-provider';
import { SEMRUSH_POSITION_PAGE_SIZE } from './position-tracking-semrush';

export type SemrushRankingsCache = {
    get(key: string): Promise<unknown | undefined>;
    set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
};

export const SEMRUSH_RANKINGS_CACHE_TTL_PAST = 2_592_000;
export const SEMRUSH_RANKINGS_CACHE_TTL_TODAY = 21_600;

const namespace = 'semrush-rankings';
// Bump when the parsed values change so older cached pages are not served. v3: local pack flags, volume and history.
const CACHE_VERSION = 3;

async function runtimeCache() {
    if (process.env.VERCEL !== '1') return undefined;
    const { getCache } = await import('@vercel/functions');
    return getCache({
        namespace,
        // The SDK's 32-bit default hash can collide across organizations.
        keyHashFunction: (key: string) => createHash('sha256').update(key).digest('hex'),
    });
}

export const vercelRankingsCache: SemrushRankingsCache = {
    async get(key) {
        try {
            return (await (await runtimeCache())?.get(key)) ?? undefined;
        } catch {
            return undefined;
        }
    },
    async set(key, value, ttlSeconds) {
        try {
            await (await runtimeCache())?.set(key, value, { ttl: ttlSeconds, name: namespace });
        } catch {
            // Rankings still work when Runtime Cache is unavailable.
        }
    },
};

export function createMemoryRankingsCache(now: () => number = Date.now): SemrushRankingsCache {
    const entries = new Map<string, { value: unknown; expiresAt: number }>();
    return {
        async get(key) {
            const entry = entries.get(key);
            if (!entry) return undefined;
            if (entry.expiresAt <= now()) {
                entries.delete(key);
                return undefined;
            }
            return entry.value;
        },
        async set(key, value, ttlSeconds) {
            entries.set(key, { value, expiresAt: now() + ttlSeconds * 1000 });
        },
    };
}

export function semrushRankingsCacheKey({
    organizationId, campaignId, priorDate, currentDate, offset, businessName = null,
    limit = SEMRUSH_POSITION_PAGE_SIZE, channel = 'ORGANIC',
}: {
    organizationId: string;
    campaignId: string;
    priorDate: string;
    currentDate: string;
    offset: number;
    businessName?: string | null;
    limit?: number;
    channel?: string;
}): string {
    return JSON.stringify([CACHE_VERSION, organizationId, campaignId, priorDate, currentDate, offset, limit, channel, businessName]);
}

export function semrushRankingsCacheTtl(priorDate: string, currentDate: string, today: string): number | null {
    if (priorDate > today || currentDate > today) return null;
    if (priorDate === today || currentDate === today) return SEMRUSH_RANKINGS_CACHE_TTL_TODAY;
    return SEMRUSH_RANKINGS_CACHE_TTL_PAST;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isNullableInteger = (value: unknown): boolean => value === null || Number.isInteger(value);

export function isSemrushRankingsPage(value: unknown): value is Awaited<ReturnType<typeof getSemrushPositionPage>> {
    return isRecord(value) && isCount(value.total) && isCount(value.consumedRows)
        && Array.isArray(value.rows) && value.rows.length === value.consumedRows
        && value.rows.length <= SEMRUSH_POSITION_PAGE_SIZE
        && value.rows.every(row => isRecord(row) && typeof row.keyword === 'string'
            && isNullableInteger(row.priorPosition) && isNullableInteger(row.position)
            && typeof row.priorLocalPack === 'boolean' && typeof row.localPack === 'boolean'
            && (row.volume === null || (typeof row.volume === 'number' && Number.isInteger(row.volume) && row.volume >= 0))
            && Array.isArray(row.history) && row.history.every(point =>
                isRecord(point) && typeof point.date === 'string' && isNullableInteger(point.position))
            && isNullableInteger(row.movement) && (row.url === null || typeof row.url === 'string'));
}
