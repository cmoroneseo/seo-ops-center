import type { SupabaseClient } from '@supabase/supabase-js';
import type { GoogleEventRow, GoogleStatusResult } from './google-status.ts';

/**
 * Google writes for public.search_events (migration 181). Server-side only,
 * through the service role. A missing table raises SearchEventsUnavailable
 * so the cron can skip quietly until the migration is applied.
 */

export class SearchEventsUnavailable extends Error {
    constructor() {
        super('Search events storage is not set up yet.');
        this.name = 'SearchEventsUnavailable';
    }
}

export function missingTable(error: { code?: string } | null): boolean {
    return error?.code === '42P01' || error?.code === 'PGRST205';
}

type Columns = Record<string, string | null>;

/**
 * One idempotent write plan for a Google read. Each upsert batch has the same
 * columns in every row and conflicts on (source, external_id), so running the
 * same plan twice changes nothing. "finish" only updates rows that exist.
 */
export interface GoogleWritePlan {
    upserts: Columns[][];
    finish: { externalId: string; endedAt: string }[];
}

function full(row: GoogleEventRow, now: string): Columns {
    return {
        source: 'google_status',
        external_id: row.externalId,
        kind: row.kind,
        title: row.title,
        status: row.status,
        announced_at: row.announcedAt,
        started_at: row.startedAt,
        ended_at: row.endedAt,
        source_url: row.sourceUrl,
        updated_at: now,
    };
}

export function googleWritePlan(result: Extract<GoogleStatusResult, { ok: true }>, now: string): GoogleWritePlan {
    if (result.source === 'json') {
        return { upserts: result.rows.length ? [result.rows.map(row => full(row, now))] : [], finish: [] };
    }
    const announce: Columns[] = [];
    const start: Columns[] = [];
    const finish: GoogleWritePlan['finish'] = [];
    for (const change of result.changes) {
        if (change.change === 'complete') {
            finish.push({ externalId: change.externalId, endedAt: change.endedAt });
        } else if (change.change === 'start') {
            // The feed does not repeat the announcement date. Leave it as stored.
            const { announced_at: _announced, ...columns } = full(change.row, now);
            void _announced;
            start.push(columns);
        } else {
            announce.push(full(change.row, now));
        }
    }
    return { upserts: [announce, start].filter(batch => batch.length > 0), finish };
}

export async function applyGoogleWritePlan(client: SupabaseClient, plan: GoogleWritePlan, now: string): Promise<number> {
    let written = 0;
    for (const batch of plan.upserts) {
        const { error } = await client.from('search_events').upsert(batch, { onConflict: 'source,external_id' });
        if (error) {
            if (missingTable(error)) throw new SearchEventsUnavailable();
            throw new Error('Search events could not be saved.');
        }
        written += batch.length;
    }
    for (const item of plan.finish) {
        const { error } = await client.from('search_events')
            .update({ status: 'complete', ended_at: item.endedAt, updated_at: now })
            .eq('source', 'google_status')
            .eq('external_id', item.externalId)
            .not('started_at', 'is', null);
        if (error) {
            if (missingTable(error)) throw new SearchEventsUnavailable();
            throw new Error('Search events could not be saved.');
        }
        written += 1;
    }
    return written;
}
