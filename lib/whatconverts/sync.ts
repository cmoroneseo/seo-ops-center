import {
    InvalidProfileError, NotConfiguredError, WhatConvertsApiError, utcSeconds,
    type createWhatConvertsClient, type SyncWindow,
} from './client';
import { leadId, leadToRow, mergeRanges, type LeadRow } from './normalize';
import { MappingConflictError, MigrationMissingError, type Profile, type WhatConvertsStore } from './store';

interface SyncDeps {
    store: WhatConvertsStore;
    api: Pick<ReturnType<typeof createWhatConvertsClient>, 'leadPages'>;
    signal?: AbortSignal;
    now?: () => number;
}

function rollingWindow(now: number): SyncWindow {
    return { startDateIso: utcSeconds(now - 30 * 86_400_000), endDateIso: utcSeconds(now) };
}

function safeMessage(error: unknown) {
    if (error instanceof InvalidProfileError) return 'WhatConverts profile is unreadable (HTTP 410).';
    if (error instanceof NotConfiguredError) return 'WhatConverts is not configured.';
    if (error instanceof WhatConvertsApiError && error.status) return 'WhatConverts request failed (HTTP ' + error.status + ').';
    if (error instanceof MigrationMissingError) return 'WhatConverts storage requires migration 190.';
    return 'WhatConverts sync failed.';
}

export async function syncProfile(deps: SyncDeps, profile: Profile, window?: SyncWindow) {
    const { store, api, signal, now = Date.now } = deps;
    const range = window ?? rollingWindow(now());
    try {
        const domain = await store.domain(profile);
        const scope = { ...profile, domain };
        const pages = api.leadPages({ ...range, profileId: profile.profileId, accountId: profile.accountId });
        const mapped = new Map<number, LeadRow | null>();
        // Retain only allowlisted rows between pages, even during a multi-year backfill.
        for await (const leads of pages) {
            const at = new Date(now()).toISOString();
            for (const lead of leads) {
                if (Number(lead.profile_id) !== profile.profileId || Number(lead.account_id) !== profile.accountId) {
                    throw new Error('Unexpected WhatConverts profile.');
                }
                mapped.set(leadId(lead), leadToRow(lead, scope, at));
            }
        }

        // Complete every fetch and validate the mapping before making any lead writes.
        signal?.throwIfAborted();
        if ((await store.get(profile))?.updatedAt !== profile.updatedAt) throw new MappingConflictError();
        // Empty pulls otherwise bypass the leads table during a partial migration.
        if (mapped.size === 0) await store.checkLeadStorage(profile);
        const rows: LeadRow[] = [];
        const excluded: number[] = [];
        for (const [id, row] of mapped) {
            if (row) rows.push(row);
            else excluded.push(id);
        }
        for (let i = 0; i < rows.length; i += 500) {
            signal?.throwIfAborted();
            await store.upsert(rows.slice(i, i + 500));
        }
        for (let i = 0; i < excluded.length; i += 100) {
            signal?.throwIfAborted();
            await store.exclude(profile, excluded.slice(i, i + 100));
        }
        await store.finish(profile, { status: 'ok', at: new Date(now()).toISOString(), ranges: mergeRanges(profile.syncedRanges, range) });
        return { status: 'ok' as const, upserted: rows.length };
    } catch (error) {
        if (error instanceof MappingConflictError) throw error;
        const status = error instanceof InvalidProfileError ? 'invalid_profile_410' as const : 'error' as const;
        const message = safeMessage(error);
        await store.finish(profile, { status, message });
        if (error instanceof MigrationMissingError) throw error;
        return { status, error: message };
    }
}

/** Oldest attempt first. Share the deadline with the HTTP client and stop between batches. */
export async function syncMappedClients(deps: SyncDeps, organizationId: string) {
    const profiles = await deps.store.listActive(organizationId);
    const summary = { ok: 0, invalid_profile_410: 0, error: 0, deferred: 0 };
    for (const profile of profiles) {
        if (deps.signal?.aborted) {
            summary.deferred = profiles.length - summary.ok - summary.error - summary.invalid_profile_410;
            break;
        }
        try {
            const result = await syncProfile(deps, profile);
            summary[result.status]++;
        } catch (error) {
            if (error instanceof MigrationMissingError) throw error;
            // A failed status write or concurrent remap must not stop other clients.
            summary.error++;
        }
    }
    return summary;
}
