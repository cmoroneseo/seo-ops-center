import type { createAdminClient } from '@/lib/supabase/admin';
import { historyDates, historyWindow, rowToHistoryDay, rowToHistoryFact } from '@/lib/gsc/history';
import { missingGscPropertyResponse } from '@/lib/gsc/property-gate';

/**
 * GET /api/integrations/google/gsc/history, with its collaborators injected so
 * the handler can be tested without Next or Supabase.
 *
 * Default (no `savedOnly`): unchanged from before. Reading the selected
 * property queues a background Search Console sync.
 *
 * `savedOnly=1`: the caller wants data already saved in the database and
 * nothing else. No sync is queued, Google is not called, nothing is written.
 * The response adds `savedOnly`, `lastSyncedAt`, `latestDataDate` and `empty`
 * so the page can say how fresh the saved data is.
 */

export const GSC_SAVED_ONLY_PARAM = 'savedOnly';

/** Strict: only the exact value `1` turns saved-only on. Anything else is off. */
export function parseSavedOnly(params: URLSearchParams): boolean {
    return params.get(GSC_SAVED_ONLY_PARAM) === '1';
}

type Authorization =
    | { ok: true; organizationId: string; clientId: string }
    | { ok: false; status: number; error: string };

export interface GscHistoryReadDeps {
    authorize: (clientId: string | null) => Promise<Authorization>;
    admin: () => Pick<ReturnType<typeof createAdminClient>, 'from'>;
    /** Queues a background sync. Never called in saved-only mode. */
    scheduleSync: (organizationId: string, clientId: string) => void;
}

const CONNECTION_COLUMNS = 'site_url:credentials->>site_url,sync_status,error_message';

export async function readGscHistory(req: Request, deps: GscHistoryReadDeps): Promise<Response> {
    const params = new URL(req.url).searchParams;
    // Authorization and tenant checks run first and identically in both modes.
    const auth = await deps.authorize(params.get('clientId'));
    if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
    const savedOnly = parseSavedOnly(params);
    const range = { start: params.get('start') ?? historyWindow().start, end: params.get('end') ?? historyWindow().end };
    let dates: string[];
    try { dates = historyDates(range.start, range.end); } catch { return Response.json({ error: 'Invalid date range (maximum 31 days)' }, { status: 400 }); }
    const admin = deps.admin();
    const { data: connection, error: connectionError } = await admin.from('client_integrations')
        .select(savedOnly ? CONNECTION_COLUMNS + ',last_synced_at' : CONNECTION_COLUMNS)
        .eq('organization_id', auth.organizationId).eq('client_id', auth.clientId).eq('service', 'gsc').maybeSingle<{
            site_url: string | null; sync_status: string | null; error_message: string | null; last_synced_at?: string | null;
        }>();
    if (connectionError) return Response.json({ error: 'Unable to read selected property' }, { status: 500 });
    const property = params.get('property') ?? connection?.site_url;
    if (!property) return missingGscPropertyResponse(range);
    const { data: days, error } = await admin.from('gsc_history_days').select('id,data_date,imported_at,page_limited,query_limited,is_incomplete').eq('organization_id', auth.organizationId).eq('client_id', auth.clientId).eq('property', property).gte('data_date', range.start).lte('data_date', range.end).order('data_date');
    if (error) return Response.json({ error: 'Unable to read history' }, { status: 500 });
    if (!savedOnly && property === connection?.site_url) deps.scheduleSync(auth.organizationId, auth.clientId);
    const grain = params.get('grain') ?? 'query_page';
    const offset = Number(params.get('offset') ?? 0);
    if (!['property', 'page', 'query_page'].includes(grain) || !Number.isSafeInteger(offset) || offset < 0) return Response.json({ error: 'Invalid grain or offset' }, { status: 400 });
    const { data: rows, error: rowsError } = days?.length ? await admin.from('gsc_history_facts').select('id,day_id,page,query,clicks,impressions,position').in('day_id', days.map(day => day.id)).eq('grain', grain).order('id').range(offset, offset + 500) : { data: [], error: null };
    if (rowsError) return Response.json({ error: 'Unable to read history rows' }, { status: 500 });
    const connectionHealth = connection?.sync_status === 'error' ? (connection.error_message === 'Google authorization expired. Reconnect this integration.' ? 'reconnect' : 'interrupted') : 'connected';
    const body = { connectionHealth, property, ...range, grain, days: (days ?? []).map(rowToHistoryDay), missingDates: dates.filter(date => !days?.some(day => day.data_date === date)), rows: (rows ?? []).slice(0, 500).map(rowToHistoryFact), nextOffset: (rows?.length ?? 0) > 500 ? offset + 500 : null, coverageNote: 'Google returns available top rows, not every query. Query/page and page totals must not be treated as property totals.' };
    if (!savedOnly) return Response.json(body);
    const saved = (days ?? []).map(day => day.data_date as string).sort();
    return Response.json({
        ...body,
        savedOnly: true,
        // The connection's sync time belongs to the selected property only.
        lastSyncedAt: property === connection?.site_url ? connection?.last_synced_at ?? null : null,
        latestDataDate: saved.length ? saved[saved.length - 1] : null,
        empty: saved.length === 0,
    });
}
