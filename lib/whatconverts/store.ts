import type { SupabaseClient } from '@supabase/supabase-js';
import type { SearchReportingAdmin } from '@/lib/search-reporting/load';
import { loadClientDomainScope } from '@/lib/search-reporting/tracked-pages-load';
import type { SyncWindow } from './client';
import type { LeadRow, SyncStatus } from './normalize';

const PROFILES = 'client_whatconverts_profiles';
const LEADS = 'whatconverts_leads';
const COLUMNS = 'organization_id,client_id,account_id,profile_id,host_aliases,sync_status,last_synced_at,last_error,synced_ranges,updated_at';

export interface Scope { organizationId: string; clientId: string }
export interface Mapping { accountId: number; profileId: number; hostAliases: string[] }
interface ProfileRow {
    organization_id: string; client_id: string; account_id: number; profile_id: number; host_aliases: string[];
    sync_status: SyncStatus; last_synced_at: string | null; last_error: string | null; synced_ranges: SyncWindow[]; updated_at: string;
}

function rowToProfile(row: ProfileRow) {
    return {
        organizationId: row.organization_id, clientId: row.client_id, accountId: row.account_id,
        profileId: row.profile_id, hostAliases: row.host_aliases, syncStatus: row.sync_status,
        lastSyncedAt: row.last_synced_at, lastError: row.last_error, syncedRanges: row.synced_ranges, updatedAt: row.updated_at,
    };
}
export type Profile = ReturnType<typeof rowToProfile>;
export class MigrationMissingError extends Error {
    constructor() { super('WhatConverts storage is unavailable. Apply migration 190.'); }
}
export class MappingConflictError extends Error {}

function check(error: { code?: string } | null) {
    if (!error) return;
    if (error.code === '42P01' || error.code === 'PGRST205') throw new MigrationMissingError();
    if (error.code === '23505') throw new MappingConflictError();
    throw new Error('WhatConverts storage failed.');
}

export function createWhatConvertsStore(db: SupabaseClient) {
    async function get(scope: Scope) {
        const { data, error } = await db.from(PROFILES).select(COLUMNS)
            .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId).maybeSingle();
        check(error);
        return data ? rowToProfile(data) : null;
    }

    // Never let a stale sync overwrite a replacement mapping or its coverage.
    async function update(profile: Profile, patch: Record<string, unknown>) {
        const { data, error } = await db.from(PROFILES).update({ ...patch, updated_at: new Date().toISOString() })
            .eq('organization_id', profile.organizationId).eq('client_id', profile.clientId)
            .eq('profile_id', profile.profileId).eq('updated_at', profile.updatedAt)
            .select(COLUMNS).maybeSingle();
        check(error);
        if (!data) throw new MappingConflictError();
        return rowToProfile(data);
    }

    return {
        get,
        async save(scope: Scope, mapping: Mapping) {
            const current = await get(scope);
            const fields = { account_id: mapping.accountId, profile_id: mapping.profileId, host_aliases: mapping.hostAliases };
            if (current) {
                if (current.accountId === mapping.accountId && current.profileId === mapping.profileId &&
                    JSON.stringify(current.hostAliases) === JSON.stringify(mapping.hostAliases)) return current;
                return update(current, { ...fields, sync_status: 'never_synced', last_synced_at: null, last_error: null, synced_ranges: [] });
            }
            const { data, error } = await db.from(PROFILES).insert({
                organization_id: scope.organizationId, client_id: scope.clientId, ...fields,
            }).select(COLUMNS).single();
            check(error);
            if (!data) throw new Error('WhatConverts mapping was not saved.');
            return rowToProfile(data);
        },
        async remove(scope: Scope) {
            const { error } = await db.from(PROFILES).delete()
                .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId);
            check(error);
        },
        async listActive(organizationId: string) {
            const profiles: Profile[] = [];
            for (let from = 0; ; from += 500) {
                const { data, error } = await db.from(PROFILES).select(COLUMNS + ',clients!inner(status)')
                    .eq('organization_id', organizationId).eq('clients.organization_id', organizationId).eq('clients.status', 'active')
                    .order('updated_at').order('client_id').range(from, from + 499);
                check(error);
                const rows = (data ?? []) as unknown as ProfileRow[];
                profiles.push(...rows.map(rowToProfile));
                if (rows.length < 500) return profiles;
            }
        },
        async domain(scope: Scope) {
            const { domain } = await loadClientDomainScope(db as unknown as SearchReportingAdmin, scope.organizationId, scope.clientId);
            return domain;
        },
        async checkLeadStorage(scope: Scope) {
            const { error } = await db.from(LEADS).select('lead_id', { head: true })
                .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId).limit(1);
            check(error);
        },
        async upsert(rows: LeadRow[]) {
            const { error } = await db.from(LEADS).upsert(rows, { onConflict: 'lead_id' });
            check(error);
        },
        // A repeat pull can flag a previously counted lead as spam, duplicate or in progress.
        async exclude(profile: Profile, ids: number[]) {
            const { error } = await db.from(LEADS).delete().eq('organization_id', profile.organizationId)
                .eq('client_id', profile.clientId).eq('profile_id', profile.profileId).in('lead_id', ids);
            check(error);
        },
        async finish(profile: Profile, result: { status: 'ok'; at: string; ranges: SyncWindow[] } |
            { status: 'error' | 'invalid_profile_410'; message: string }) {
            await update(profile, result.status === 'ok'
                ? { sync_status: 'ok', last_error: null, last_synced_at: result.at, synced_ranges: result.ranges }
                : { sync_status: result.status, last_error: result.message });
        },
    };
}
export type WhatConvertsStore = ReturnType<typeof createWhatConvertsStore>;
