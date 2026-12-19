import { normalizeGa4LandingPage } from '@/lib/ga4/sync';

export interface Ga4LandingRow {
    date: string;
    norm: string;
    raw: string | null;
    keyEvents: number | null;
}

export interface Ga4DailyRow {
    date: string;
    keyEvents: number;
}

function landingIdentity(value: string) {
    const trimmed = value.trim();
    if (trimmed.startsWith('/')) {
        const path = normalizeGa4LandingPage(trimmed);
        return path ? { host: null, path } : null;
    }
    // A non-path must include a host. In particular, "(not set)" is never root.
    const hosted = /^(?:https?:\/\/)?([a-z0-9.-]+)(\/[^?#]*)?(?:[?#].*)?$/i.exec(trimmed);
    if (!hosted) return null;
    const host = hosted[1].toLowerCase().replace(/^www\./, '');
    const path = normalizeGa4LandingPage(hosted[2] || '/');
    return path ? { host, path } : null;
}

function rowIdentity(norm: string, raw: string | null) {
    const landing = landingIdentity(norm);
    if (!landing || !raw || raw.startsWith('/')) return landing;

    // Sync collapses the scheme's double slash and prepends a slash to host+path.
    // Recover the host from raw only when it agrees with the stored identity.
    const original = landingIdentity(raw);
    if (!original || (landing.host && landing.host !== original.host)) return null;
    return original.path === landing.path || normalizeGa4LandingPage(raw) === norm ? original : null;
}

/** Use the indexed landing_page_norm, including how sync would store a hosted value. */
export function ga4LandingNorms(pageKeys: readonly string[]): string[] {
    const norms = new Set<string>();
    for (const key of pageKeys) {
        const page = landingIdentity(key);
        if (!page?.host) continue;
        norms.add(page.path);
        for (const prefix of ['', 'http://', 'https://']) {
            for (const host of [page.host, 'www.' + page.host]) {
                const norm = normalizeGa4LandingPage(prefix + host + page.path);
                if (norm) norms.add(norm);
            }
        }
    }
    return [...norms];
}

export function buildGa4Daily(pageKeys: readonly string[], rows: readonly Ga4LandingRow[]): Record<string, Ga4DailyRow[]> {
    const byPath = new Map<string, { key: string; host: string }[]>();
    for (const key of new Set(pageKeys)) {
        const page = landingIdentity(key);
        if (!page?.host) continue;
        const matches = byPath.get(page.path) ?? [];
        matches.push({ key, host: page.host });
        byPath.set(page.path, matches);
    }

    const measured = new Map<string, Map<string, number>>();
    for (const { date, norm, raw, keyEvents } of rows) {
        if (keyEvents == null || !Number.isFinite(keyEvents) || keyEvents < 0) continue;
        const landing = rowIdentity(norm, raw);
        if (!landing) continue;
        for (const { key, host } of byPath.get(landing.path) ?? []) {
            if (landing.host && landing.host !== host) continue;
            const days = measured.get(key) ?? new Map<string, number>();
            days.set(date, (days.get(date) ?? 0) + keyEvents);
            measured.set(key, days);
        }
    }

    const daily: Record<string, Ga4DailyRow[]> = {};
    for (const [key, days] of measured) {
        daily[key] = [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, keyEvents]) => ({ date, keyEvents }));
    }
    return daily;
}

/** Even on synced days GA4 can omit a page. Only measured rows establish a total, including zero. */
export function ga4WindowTotal(daily: ReadonlyMap<string, Ga4DailyRow>, dates: readonly string[]): number | null {
    let total: number | null = null;
    for (const date of dates) {
        const value = daily.get(date)?.keyEvents;
        if (value != null) total = (total ?? 0) + value;
    }
    return total;
}
