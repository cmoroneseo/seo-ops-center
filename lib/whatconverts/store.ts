import type { SeoLeadRow } from './leads';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SearchReportingAdmin } from '@/lib/search-reporting/load';
import { loadClientDomainScope } from '@/lib/search-reporting/tracked-pages-load';
import type { SyncWindow } from './client';
import { SEO_BUCKETS, type LeadRow, type SeoChannel, type SyncStatus } from './normalize';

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

const REPORT_COLUMNS = 'lead_id,date_created,lead_date_pt,lead_type,landing_host,landing_path,page_key,channel_bucket,lead_source,answer_status,call_duration_seconds,is_qualified_call,phone_name,spam,duplicate';

type LeadScope = Pick<Profile, 'organizationId' | 'clientId' | 'profileId'>;

function seoQuery(db: SupabaseClient, profile: LeadScope, start: string, end: string, columns: string) {
    return db.from(LEADS).select(columns)
        .eq('organization_id', profile.organizationId).eq('client_id', profile.clientId).eq('profile_id', profile.profileId)
        .in('channel_bucket', [...SEO_BUCKETS]).eq('spam', false).eq('duplicate', false)
        .gte('lead_date_pt', start).lte('lead_date_pt', end).order('lead_id');
}

async function readAll<T>(query: (from: number, to: number) => PromiseLike<{
    data: unknown[] | null; error: { code?: string } | null;
}>) {
    const rows: T[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await query(from, from + 999);
        check(error);
        rows.push(...(data ?? []) as T[]);
        if (!data || data.length < 1000) return rows;
    }
}

export async function readSeoReport(db: SupabaseClient, profile: Profile, start: string, end: string) {
    const [rows, pages] = await Promise.all([
        readAll<SeoLeadRow>((from, to) => seoQuery(db, profile, start, end, REPORT_COLUMNS).range(from, to)),
        // Tracked pages are keyed by client_id (the authorized client), page_key.
        readAll<{ page_key: string }>((from, to) => db.from('client_tracked_pages').select('page_key')
            .eq('client_id', profile.clientId).order('page_key').range(from, to)),
    ]);
    return { rows, tracked: new Set(pages.map(page => page.page_key)) };
}

// Coverage checks do not need account details, host aliases or sync diagnostics.
export async function readPortalLeadProfile(db: SupabaseClient, scope: Scope) {
    const { data, error } = await db.from(PROFILES)
        .select('organization_id,client_id,profile_id,sync_status,synced_ranges')
        .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId)
        .maybeSingle<Pick<ProfileRow, 'organization_id' | 'client_id' | 'profile_id' | 'sync_status' | 'synced_ranges'>>();
    check(error);
    if (!data || data.organization_id !== scope.organizationId || data.client_id !== scope.clientId ||
        !Number.isSafeInteger(data.profile_id) || data.profile_id <= 0) return null;
    return {
        organizationId: data.organization_id, clientId: data.client_id, profileId: data.profile_id,
        syncStatus: data.sync_status, syncedRanges: data.synced_ranges,
    };
}

// Keep this projection independent of the staff feed. The shared query orders
// by the unique key for stable pagination, but never returns it here.
export function readPortalLeadRows(db: SupabaseClient, profile: LeadScope, start: string, end: string) {
    type Row = Pick<LeadRow, 'channel_bucket' | 'lead_type' | 'date_created' | 'answer_status' | 'is_qualified_call'>;
    return readAll<Row>((from, to) => seoQuery(db, profile, start, end,
        'channel_bucket,lead_type,date_created,answer_status,is_qualified_call').range(from, to));
}

// The Overview card needs neither prior-period rows nor any individual lead details.
export async function readSeoSummary(db: SupabaseClient, profile: Profile, start: string, end: string) {
    const rows = await readAll<{ channel_bucket: SeoChannel }>((from, to) =>
        seoQuery(db, profile, start, end, 'channel_bucket').range(from, to));
    const organic = rows.filter(row => row.channel_bucket === 'organic').length;
    const gbp = rows.filter(row => row.channel_bucket === 'gbp').length;
    const ai = rows.filter(row => row.channel_bucket === 'ai').length;
    return { organic, gbp, ai, total: organic + gbp + ai };
}

export async function readAgencyProfiles(db: SupabaseClient, organizationId: string) {
    const rows = await readAll<Pick<ProfileRow, 'client_id' | 'profile_id' | 'sync_status' | 'last_synced_at' | 'synced_ranges'>>(
        (from, to) => db.from(PROFILES).select('client_id,profile_id,sync_status,last_synced_at,synced_ranges')
            .eq('organization_id', organizationId).order('client_id').range(from, to));
    return rows.map(row => ({
        organizationId, clientId: row.client_id, profileId: row.profile_id,
        syncStatus: row.sync_status, lastSyncedAt: row.last_synced_at, syncedRanges: row.synced_ranges,
    }));
}

type AgencyLead = Pick<LeadRow, 'client_id' | 'profile_id' | 'channel_bucket' | 'lead_type' | 'is_qualified_call'>;

export async function readAgencyLeads(db: SupabaseClient, organizationId: string, start: string, clientsByEnd: Map<string, string[]>) {
    const ends = [...clientsByEnd.keys()].sort();
    if (!ends.length) return [];
    // Usually all covered profiles share one end. If Pacific today is complete for
    // only some, restrict the extra dates to those clients without selecting dates.
    const later = ends.slice(1).map(end =>
        'and(client_id.in.(' + clientsByEnd.get(end)!.join(',') + '),lead_date_pt.lte.' + end + ')');
    return readAll<AgencyLead>((from, to) => {
        const query = db.from(LEADS).select('client_id,profile_id,channel_bucket,lead_type,is_qualified_call')
            .eq('organization_id', organizationId).gte('lead_date_pt', start).lte('lead_date_pt', ends.at(-1)!)
            .in('channel_bucket', [...SEO_BUCKETS]).eq('spam', false).eq('duplicate', false);
        if (later.length) query.or(['lead_date_pt.lte.' + ends[0], ...later].join(','));
        return query.order('lead_id').range(from, to);
    });
}
