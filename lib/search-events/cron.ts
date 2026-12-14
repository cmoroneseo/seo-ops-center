import { fetchGoogleStatus, type GoogleStatusResult } from './google-status.ts';
import { googleWritePlan, SearchEventsUnavailable, type GoogleWritePlan } from './store.ts';

export interface SearchEventsCronDependencies {
    enabled(): boolean;
    read(): Promise<GoogleStatusResult>;
    write(plan: GoogleWritePlan, now: string): Promise<number>;
    now(): Date;
}

export type SearchEventsCronResult =
    | { enabled: false }
    | { enabled: true; source: 'json' | 'atom'; written: number }
    | { enabled: true; skipped: string }
    | { error: string };

/**
 * Reads Google's status dashboard and upserts one row per incident. Safe to
 * run any number of times. A failed read writes nothing and keeps the rows
 * from the last good read.
 */
export async function handleSearchEventsCron(deps: SearchEventsCronDependencies): Promise<SearchEventsCronResult> {
    if (!deps.enabled()) return { enabled: false };
    const result = await deps.read();
    if (!result.ok) return { error: result.error };
    const now = deps.now().toISOString();
    try {
        const written = await deps.write(googleWritePlan(result, now), now);
        return { enabled: true, source: result.source, written };
    } catch (error) {
        if (error instanceof SearchEventsUnavailable) return { enabled: true, skipped: 'Apply migration 181 before search events are saved.' };
        return { error: error instanceof Error ? error.message : 'Search events could not be saved.' };
    }
}

export { fetchGoogleStatus };
