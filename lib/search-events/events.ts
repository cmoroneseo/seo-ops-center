import type { SupabaseClient } from '@supabase/supabase-js';
import { isEventKind, type ManualEventKind, type SearchEvent, type SearchEventStatus } from './model.ts';
import { missingTable, SearchEventsUnavailable } from './store.ts';

/** Listing search events, and the team's own notes (Settings). Server-only, service role after a route check. */

interface Row {
    id: string;
    source: string;
    kind: string;
    title: string;
    status: string;
    announced_at: string | null;
    started_at: string | null;
    ended_at: string | null;
    source_url: string | null;
    created_by: string | null;
}

const COLUMNS = 'id, source, kind, title, status, announced_at, started_at, ended_at, source_url, created_by';

function present(row: Row, names: ReadonlyMap<string, string> = new Map()): SearchEvent | null {
    if (!isEventKind(row.kind)) return null;
    if (row.source !== 'google_status' && row.source !== 'manual') return null;
    if (row.status !== 'announced' && row.status !== 'rolling_out' && row.status !== 'complete') return null;
    return {
        id: row.id,
        source: row.source,
        kind: row.kind,
        title: row.title,
        status: row.status,
        announcedAt: row.announced_at,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        sourceUrl: row.source_url,
        addedBy: row.source === 'manual' && row.created_by ? names.get(row.created_by) ?? null : null,
    };
}

async function authorNames(client: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const { data } = await client.from('users').select('id, full_name, email').in('id', unique);
    return new Map(((data ?? []) as { id: string; full_name: string | null; email: string }[])
        .map(user => [user.id, user.full_name?.trim() || user.email]));
}

/** Google events plus this organization's notes, newest first. Null before migration 181. */
export async function listSearchEvents(client: SupabaseClient, organizationId: string): Promise<SearchEvent[] | null> {
    const { data, error } = await client.from('search_events')
        .select(COLUMNS)
        .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
        .order('started_at', { ascending: false, nullsFirst: true })
        .limit(500);
    if (error) {
        if (missingTable(error)) return null;
        throw new Error('Search events could not be loaded.');
    }
    const rows = (data ?? []) as Row[];
    const names = await authorNames(client, rows.flatMap(row => (row.created_by ? [row.created_by] : [])));
    return rows.flatMap(row => present(row, names) ?? []);
}

export interface ManualEventInput {
    title: string;
    kind: ManualEventKind;
    /** YYYY-MM-DD */
    startDate: string;
    /** YYYY-MM-DD, or null while it is still going on. */
    endDate: string | null;
}

function manualColumns(input: ManualEventInput, now: string) {
    const status: SearchEventStatus = input.endDate ? 'complete' : 'rolling_out';
    return {
        title: input.title,
        kind: input.kind,
        status,
        started_at: `${input.startDate}T00:00:00Z`,
        ended_at: input.endDate ? `${input.endDate}T00:00:00Z` : null,
        updated_at: now,
    };
}

async function writeManual(query: PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<SearchEvent | null> {
    const { data, error } = await query;
    if (error) {
        if (missingTable(error)) throw new SearchEventsUnavailable();
        throw new Error('The note could not be saved.');
    }
    return data ? present(data as Row) : null;
}

export function createManualEvent(client: SupabaseClient, organizationId: string, userId: string, input: ManualEventInput, now: string) {
    return writeManual(client.from('search_events')
        .insert({ ...manualColumns(input, now), source: 'manual', organization_id: organizationId, created_by: userId, announced_at: null })
        .select(COLUMNS)
        .single());
}

/** Only this organization's manual notes can change. Returns null when there is no such note. */
export function updateManualEvent(client: SupabaseClient, organizationId: string, id: string, input: ManualEventInput, now: string) {
    return writeManual(client.from('search_events')
        .update(manualColumns(input, now))
        .eq('id', id)
        .eq('organization_id', organizationId)
        .eq('source', 'manual')
        .select(COLUMNS)
        .maybeSingle());
}

export async function deleteManualEvent(client: SupabaseClient, organizationId: string, id: string): Promise<boolean> {
    const { data, error } = await client.from('search_events')
        .delete()
        .eq('id', id)
        .eq('organization_id', organizationId)
        .eq('source', 'manual')
        .select('id');
    if (error) {
        if (missingTable(error)) throw new SearchEventsUnavailable();
        throw new Error('The note could not be deleted.');
    }
    return (data ?? []).length > 0;
}
