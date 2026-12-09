import { aiSearchCardRange, buildAiSearchCard, sumAiMetrics, type GscAiFactRow } from '@/lib/gsc/ai-card';
import { GSC_AI_START_DATE, type GscAiDay, type GscAiFact, type GscAiRange } from '@/lib/gsc/ai-scope';
import type { createAdminClient } from './admin';

type Admin = ReturnType<typeof createAdminClient>;
type ClientScope = { organizationId: string; clientId: string };
export type GscAiProperty = ClientScope & { property: string };
const PAGE_SIZE = 500;

export function gscAiDayWriter(admin: Admin, scope: GscAiProperty, signal?: AbortSignal) {
    return async (day: GscAiDay) => {
        const request = admin.rpc('replace_gsc_ai_day', {
            p_organization_id: scope.organizationId, p_client_id: scope.clientId, p_property: scope.property,
            p_date: day.date, p_fetched_at: day.fetchedAt, p_facts: day.facts,
        });
        const { data, error } = await (signal ? request.abortSignal(signal) : request);
        // False means a newer snapshot already won.
        if (error || typeof data !== 'boolean') throw new Error('Could not save AI Search data');
        return data;
    };
}

type ReadPage<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;

async function readPages<T>(load: ReadPage<T>): Promise<T[] | null> {
    const rows: T[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await load(offset, offset + PAGE_SIZE - 1);
        if (error?.code === '42P01' || error?.code === 'PGRST205') return null;
        if (error || !data) throw new Error('Could not read AI Search data');
        rows.push(...data);
        if (data.length < PAGE_SIZE) return rows;
    }
}

export function connectedGscProperties(admin: Admin, signal?: AbortSignal) {
    return readPages((from, to) => {
        const query = admin.from('client_integrations').select('organization_id,client_id,property:credentials->>site_url')
            .eq('service', 'gsc').in('sync_status', ['active', 'error']).order('id').range(from, to);
        return signal ? query.abortSignal(signal) : query;
    });
}

export async function loadGscAiSnapshotDates(admin: Admin, scope: GscAiProperty, range: GscAiRange, signal: AbortSignal) {
    const rows = await readPages((from, to) => admin.from('gsc_ai_daily_snapshots').select('data_date')
        .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId).eq('property', scope.property)
        .gte('data_date', range.start).lte('data_date', range.end).order('data_date').range(from, to).abortSignal(signal));
    if (!rows) throw new Error('Could not read AI Search snapshots');
    return new Set(rows.map(row => row.data_date));
}

async function loadAiFacts(admin: Admin, scope: GscAiProperty, grain: GscAiFact['grain'], range: GscAiRange): Promise<GscAiFactRow[] | null> {
    const rows = await readPages((from, to) => admin.from('gsc_ai_daily_facts')
        .select('data_date,page,clicks,impressions')
        .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId).eq('property', scope.property)
        .eq('grain', grain).gte('data_date', range.start).lte('data_date', range.end)
        .order('data_date').order('page').range(from, to));
    return rows?.map(row => ({ grain, date: row.data_date, page: row.page, clicks: Number(row.clicks), impressions: Number(row.impressions) })) ?? null;
}

export async function loadGscAiMonth(admin: Admin, scope: GscAiProperty, range: GscAiRange) {
    if (range.end < GSC_AI_START_DATE) return null;
    const rows = await loadAiFacts(admin, scope, 'property', range);
    return rows ? sumAiMetrics(rows) : null;
}

async function loadWebDays(admin: Admin, scope: GscAiProperty, range: GscAiRange) {
    const { data: days, error } = await admin.from('gsc_history_days').select('id,data_date')
        .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId).eq('property', scope.property)
        .eq('search_type', 'web').gte('data_date', range.start).lte('data_date', range.end);
    if (error || !days) throw new Error('Could not read web clicks');
    if (!days.length) return [];

    const { data: facts, error: factError } = await admin.from('gsc_history_facts')
        .select('day_id,clicks').eq('grain', 'property').in('day_id', days.map(day => day.id));
    if (factError || !facts) throw new Error('Could not read web clicks');
    const byDay = new Map(facts.map(fact => [fact.day_id, Number(fact.clicks)]));
    return days.map(day => ({ date: day.data_date, clicks: byDay.get(day.id) ?? 0 }));
}

export async function loadAiSearchCard(admin: Admin, client: ClientScope) {
    const connection = await admin.from('client_integrations').select('property:credentials->>site_url')
        .eq('organization_id', client.organizationId).eq('client_id', client.clientId)
        .eq('service', 'gsc').in('sync_status', ['active', 'error']).maybeSingle();
    if (connection.error) throw new Error('Could not read the Search Console connection');
    const property = connection.data?.property;
    if (typeof property !== 'string' || !property) return { state: 'disconnected' } as const;
    const scope = { ...client, property };
    const snapshots = await readPages((from, to) => admin.from('gsc_ai_daily_snapshots').select('data_date')
        .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId).eq('property', scope.property)
        .order('data_date', { ascending: false }).range(from, to));
    const end = snapshots?.[0]?.data_date;
    if (!end) return { state: 'empty' } as const;

    const range = aiSearchCardRange(end);
    const [propertyRows, pages, webDays] = await Promise.all([
        loadAiFacts(admin, scope, 'property', { start: GSC_AI_START_DATE, end }),
        loadAiFacts(admin, scope, 'page', range),
        loadWebDays(admin, scope, range).catch(() => []),
    ]);
    if (!propertyRows || !pages) return { state: 'empty' } as const;
    return buildAiSearchCard(snapshots.map(row => row.data_date), [...propertyRows, ...pages], webDays);
}
