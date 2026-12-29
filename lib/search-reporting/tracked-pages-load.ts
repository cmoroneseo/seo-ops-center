/**
 * Load tracked-page inventory, property-wide GSC history and organic GA4 and WhatConverts conversions.
 * Daily metrics come from gsc_history_days + gsc_history_facts (page grain),
 * not gsc_live_url_days, so manually added URLs still have history.
 */

import { loadRevenue } from '@/lib/ga4/ecommerce-load';
import { ga4HistoryEnabled } from '@/lib/ga4/flags';
import { normalizeGa4LandingPage } from '@/lib/ga4/sync';
import { createAdminClient } from '@/lib/supabase/admin';
import { aggregateWhatConvertsLeadsForPages, leadDatePt, type LeadRow, type SyncStatus } from '@/lib/whatconverts/normalize';
import type { SyncWindow } from '@/lib/whatconverts/client';
import type { TrackedWhatConverts } from './tracked-pages-whatconverts';
import { ptToday } from '@/lib/sync/months';
import { buildTrackedQueries } from './tracked-pages-queries';
import { chunkList, readGrainedFacts } from './fact-read';
import { newPagePreviewEnabled } from './new-pages-config';
import { buildGa4Daily, ga4LandingNorms, type Ga4DailyRow, type Ga4LandingRow } from './tracked-pages-ga4';
import type { SearchQuery, SearchReportingAdmin } from './load';
import { checkpointWindow, trackedPageVerdict, type TrackedPageVerdict } from './tracked-pages-verdict';
import { normalizeResultUrl } from './result-url';
import {
    eachDate,
    historySpan,
    isIsoDay,
    isTrackingMode,
    mergeDailyMetrics,
    normalizeClientDomain,
    pageKeyOnDomain,
    resolveClientDomain,
    type BeforeAfterWindows,
    type TrackedDailyRow,
    type TrackingMode,
} from './tracked-pages';

export interface TrackedPageRecord {
    page_key: string;
    title: string;
    page_type: string;
    tracking_mode: TrackingMode;
    event_date: string | null;
    launch_date: string | null;
}

export type TrackedSales = Record<string, { date: string; purchases: number; revenue: number }[]>;

export interface TrackedPagesPayload {
    newPagePreviewEnabled: boolean;
    domain: string | null;
    domainNeeded: boolean;
    views: { name: string; page_keys: string[]; page_type: string | null }[];
    tracked: TrackedPageRecord[];
    published: { id: string; title: string; subtype: string | null; published_url: string; delivered_on: string | null }[];
    results: {
        connected: boolean;
        byId: Record<string, never>;
        daily: Record<string, TrackedDailyRow[]>;
        sales?: TrackedSales;
        ga4Daily: Record<string, Ga4DailyRow[]>;
        whatConverts: TrackedWhatConverts;
        verdicts: Record<string, TrackedPageVerdict>;
    };
    canEdit: boolean;
}

export interface TrackedPagesLoadInput {
    organizationId: string;
    clientId: string;
    role: string;
    now: Date;
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function integer(value: unknown): number | null {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
    if (typeof value === 'string' && /^\d+$/.test(value)) {
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) ? parsed : null;
    }
    return null;
}

function nonnegativeNumber(value: unknown): number | null {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function dayText(value: unknown): string | null {
    if (typeof value === 'string' && value.length >= 10) {
        const day = value.slice(0, 10);
        return isIsoDay(day) ? day : null;
    }
    return null;
}

export async function readPages(build: () => SearchQuery): Promise<Record<string, unknown>[]> {
    const pageSize = 1000;
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await build().range(from, from + pageSize - 1);
        if (error) throw new Error('Unable to read tracked pages');
        const batch = (data ?? []) as Record<string, unknown>[];
        rows.push(...batch);
        if (batch.length < pageSize) return rows;
    }
}

export const TRACKED_COLUMNS = 'page_key,title,page_type,tracking_mode,event_date,launch_date';

export function rowToTrackedPage(row: Record<string, unknown>): TrackedPageRecord[] {
    const pageKey = text(row.page_key);
    const title = text(row.title);
    const pageType = text(row.page_type);
    if (!pageKey || !title || !pageType) return [];
    const mode = isTrackingMode(row.tracking_mode) ? row.tracking_mode : 'launch';
    const launch = dayText(row.launch_date);
    const event = dayText(row.event_date);
    return [{
        page_key: pageKey, title, page_type: pageType, tracking_mode: mode,
        event_date: mode === 'optimization' ? event ?? launch : launch ?? event,
        launch_date: launch,
    }];
}

export async function loadClientDomainScope(
    admin: SearchReportingAdmin,
    organizationId: string,
    clientId: string,
): Promise<{ domain: string | null; property: string | null; connected: boolean; status: string | null }> {
    const clientResult = await admin.from('clients')
        .select('domain,status')
        .eq('id', clientId)
        .eq('organization_id', organizationId)
        .maybeSingle();
    if (clientResult.error) throw new Error('Unable to read tracked pages');
    const client = clientResult.data && typeof clientResult.data === 'object'
        ? clientResult.data as { domain?: unknown; status?: unknown }
        : null;
    const integrationResult = await admin.from('client_integrations')
        .select('site_url:credentials->>site_url')
        .eq('organization_id', organizationId)
        .eq('client_id', clientId)
        .eq('service', 'gsc')
        .maybeSingle();
    if (integrationResult.error) throw new Error('Unable to read tracked pages');
    const integration = integrationResult.data && typeof integrationResult.data === 'object'
        ? integrationResult.data as { site_url?: unknown }
        : null;
    const property = text(integration?.site_url);
    const domain = resolveClientDomain(text(client?.domain), property);
    return { domain, property, connected: Boolean(property), status: text(client?.status) };
}

export function readHistoryDays(
    admin: SearchReportingAdmin,
    input: { organizationId: string; clientId: string },
    property: string,
    span?: { start: string; end: string },
) {
    return readPages(() => {
        let query = admin.from('gsc_history_days')
            .select('id, data_date, is_incomplete, page_limited')
            .eq('organization_id', input.organizationId)
            .eq('client_id', input.clientId)
            .eq('property', property)
            .eq('search_type', 'web');
        if (span) query = query.gte('data_date', span.start).lte('data_date', span.end);
        return query.order('data_date', { ascending: true });
    });
}

export async function loadTrackedPageQueries(admin: SearchReportingAdmin, input: {
    organizationId: string;
    clientId: string;
    property: string | null;
    key: string;
    mode: TrackingMode;
    windows: BeforeAfterWindows;
}) {
    const { property, key, mode, windows } = input;
    if (!property) return buildTrackedQueries(mode, windows, []);
    const days = await readHistoryDays(admin, input, property, { start: windows.preStart, end: windows.postEnd });
    const dates = new Map<string, string>();
    for (const day of days) {
        const id = text(day.id);
        const date = dayText(day.data_date);
        if (id && date && !day.is_incomplete) dates.set(id, date);
    }

    // Narrow the chunked read before pagination. Recheck exact normalized identity below.
    const pagePattern = '%' + key.replace(/\/$/, '').replace(/[^a-z0-9./-]+/gi, '%') + '%';
    const { rows, failedGrains } = await readGrainedFacts(admin, {
        dayIds: [...dates.keys()],
        grains: ['query_page'],
        columns: 'day_id, grain, page, query, clicks, impressions, position, surface',
        pagePattern,
    });
    if (failedGrains.length) throw new Error('Unable to read tracked queries');
    const facts = rows.flatMap(row => {
        if (row.grain !== 'query_page' || (row.surface && row.surface !== 'organic')) return [];
        const date = dates.get(text(row.day_id) ?? '');
        const query = text(row.query);
        if (!date || !query || normalizeResultUrl(text(row.page)) !== key) return [];
        const clicks = integer(row.clicks);
        const impressions = integer(row.impressions);
        const position = nonnegativeNumber(row.position);
        if (clicks == null || impressions == null || position == null) return [];
        return [{ date, query, clicks, impressions, position }];
    });
    return buildTrackedQueries(mode, windows, facts);
}

export function buildTrackedDaily(input: {
    pageKeys: readonly string[];
    days: readonly { id: string; date: string; isIncomplete: boolean; pageLimited: boolean }[];
    facts: readonly { dayId: string; page: string; clicks: number; impressions: number; position: number; surface: string | null }[];
}): Record<string, TrackedDailyRow[]> {
    const wanted = new Set(input.pageKeys);
    const dayById = new Map(input.days.map(day => [day.id, day]));
    const metrics = new Map<string, Map<string, { clicks: number; impressions: number; position: number }[]>>();
    for (const fact of input.facts) {
        if (fact.surface && fact.surface !== 'organic') continue;
        const key = normalizeResultUrl(fact.page);
        if (!key || !wanted.has(key)) continue;
        const day = dayById.get(fact.dayId);
        if (!day || day.isIncomplete) continue;
        const byDate = metrics.get(key) ?? new Map();
        const list = byDate.get(day.date) ?? [];
        list.push({ clicks: fact.clicks, impressions: fact.impressions, position: fact.position });
        byDate.set(day.date, list);
        metrics.set(key, byDate);
    }

    const daily: Record<string, TrackedDailyRow[]> = {};
    for (const key of wanted) {
        const byDate = metrics.get(key) ?? new Map();
        const rows: TrackedDailyRow[] = [];
        for (const day of input.days) {
            if (day.isIncomplete) continue;
            const matched = byDate.get(day.date);
            if (matched?.length) {
                rows.push({ date: day.date, ...mergeDailyMetrics(matched) });
                continue;
            }
            if (day.pageLimited) continue;
            rows.push({ date: day.date, clicks: 0, impressions: 0, position: null });
        }
        daily[key] = rows;
    }
    return daily;
}

async function readGa4Daily(
    admin: SearchReportingAdmin,
    input: TrackedPagesLoadInput,
    pageKeys: string[],
    span: { start: string; end: string },
) {
    // Each landing row references a synced history day. A day alone cannot establish a page zero.
    const rows: Ga4LandingRow[] = [];
    for (const norms of chunkList(ga4LandingNorms(pageKeys), 40)) {
        const batch = await readPages(() => admin.from('ga4_landing_page_days')
            .select('day,landing_page_norm,landing_page_raw,key_events')
            .eq('organization_id', input.organizationId)
            .eq('client_id', input.clientId)
            .in('landing_page_norm', norms)
            .gte('day', span.start)
            .lte('day', span.end)
            .order('id'));
        for (const row of batch) {
            const date = dayText(row.day);
            const norm = text(row.landing_page_norm);
            const keyEvents = nonnegativeNumber(row.key_events);
            if (date && norm && keyEvents != null) {
                rows.push({ date, norm, raw: text(row.landing_page_raw), keyEvents });
            }
        }
    }
    return buildGa4Daily(pageKeys, rows);
}

async function readTrackedSales(admin: SearchReportingAdmin, input: TrackedPagesLoadInput, keys: string[], domain: string | null) {
    if (!domain || !keys.length || !ga4HistoryEnabled(process.env, input.organizationId)) return;
    const report = await loadRevenue(admin, input, input.now);
    if (!report) return;
    const paths = new Map(keys.map(key => [normalizeGa4LandingPage(key.slice(domain.length)), key]));
    const sales: TrackedSales = {};
    for (const norms of chunkList([...paths.keys()].filter((path): path is string => !!path), 40)) {
        for (const row of await report.pages(norms)) {
            const key = paths.get(row.landing_page_norm);
            if (!key) continue;
            (sales[key] ??= []).push({
                date: row.day, purchases: Number(row.ecommerce_purchases), revenue: Number(row.purchase_revenue),
            });
        }
    }
    return sales;
}

type PageLead = Pick<LeadRow, 'lead_id' | 'profile_id' | 'organization_id' | 'client_id' | 'page_key' |
    'lead_date_pt' | 'lead_type' | 'is_qualified_call' | 'channel_bucket'>;

async function readWhatConverts(
    admin: SearchReportingAdmin,
    { organizationId, clientId }: TrackedPagesLoadInput,
    pageKeys: string[],
    span: { start: string; end: string },
): Promise<TrackedWhatConverts> {
    const { data, error } = await admin.from('client_whatconverts_profiles')
        .select('profile_id,sync_status,synced_ranges')
        .eq('organization_id', organizationId).eq('client_id', clientId).maybeSingle();
    if (error) throw new Error('Unable to read WhatConverts profile');
    const profile = data as { profile_id: number; sync_status: SyncStatus; synced_ranges: SyncWindow[] } | null;
    if (!profile || profile.sync_status !== 'ok') {
        return { syncStatus: profile?.sync_status ?? 'unmapped', coveredDates: [], daily: {} };
    }

    const state = { organizationId, clientId, profileId: profile.profile_id,
        syncStatus: profile.sync_status, syncedRanges: profile.synced_ranges };
    const byDate = new Map<string, PageLead[]>();
    for (const keys of chunkList(pageKeys, 40)) {
        const rows = await readPages(() => admin.from('whatconverts_leads')
            .select('lead_id,profile_id,organization_id,client_id,page_key,lead_date_pt,lead_type,is_qualified_call,channel_bucket')
            .eq('organization_id', organizationId).eq('client_id', clientId).eq('profile_id', state.profileId)
            // Tracked Pages Calls & Forms stay organic-only: this inventory is website
            // landing-page proof for organic search, and GBP/AI often have no page_key.
            .eq('channel_bucket', 'organic').in('page_key', keys)
            .gte('lead_date_pt', span.start).lte('lead_date_pt', span.end).order('lead_id'));
        for (const row of rows as PageLead[]) {
            if (row.channel_bucket !== 'organic' || !row.page_key || !keys.includes(row.page_key)) continue;
            const leads = byDate.get(row.lead_date_pt) ?? [];
            leads.push(row);
            byDate.set(row.lead_date_pt, leads);
        }
    }

    // Coverage is shared, including days without leads. Let Part 1 resolve both
    // PT midnight boundaries, and only materialize page counts on days with leads.
    const daily: TrackedWhatConverts['daily'] = Object.fromEntries(pageKeys.map(key => [key, []]));
    const coveredDates: string[] = [];
    for (const range of state.syncedRanges) {
        const first = leadDatePt(range.startDateIso);
        const last = leadDatePt(range.endDateIso);
        for (const date of eachDate(first < span.start ? span.start : first, last > span.end ? span.end : last)) {
            const leads = byDate.get(date) ?? [];
            const keys = [...new Set(leads.map(row => row.page_key!))];
            const windows = { preStart: date, preEnd: date, postStart: date, postEnd: date };
            const totals = aggregateWhatConvertsLeadsForPages(leads, keys, windows, state);
            if (!totals.client.post) continue;
            coveredDates.push(date);
            for (const key of keys) {
                const counts = totals.pages[key].post;
                if (counts) daily[key].push({ date, ...counts });
            }
        }
    }
    return { syncStatus: 'ok', coveredDates, daily };
}

export async function loadTrackedPages(
    input: TrackedPagesLoadInput,
    admin: SearchReportingAdmin = createAdminClient() as unknown as SearchReportingAdmin,
): Promise<TrackedPagesPayload> {
    const scope = await loadClientDomainScope(admin, input.organizationId, input.clientId);
    const [trackedRows, publishedRows, viewRows] = await Promise.all([
        readPages(() => admin.from('client_tracked_pages')
            .select(TRACKED_COLUMNS)
            .eq('client_id', input.clientId)
            .order('title', { ascending: true })),
        readPages(() => admin.from('deliverables')
            .select('id,title,subtype,published_url,delivered_on')
            .eq('organization_id', input.organizationId)
            .eq('client_id', input.clientId)
            .eq('status', 'Published')
            .order('delivered_on', { ascending: true })),
        readPages(() => admin.from('client_tracked_page_views')
            .select('name,page_keys,page_type')
            .eq('client_id', input.clientId)
            .order('name', { ascending: true })),
    ]);

    const tracked = trackedRows.flatMap(rowToTrackedPage);
    const published = publishedRows.flatMap(row => {
        const id = text(row.id);
        const title = text(row.title);
        const url = text(row.published_url);
        if (!id || !title || !url) return [];
        return [{
            id,
            title,
            subtype: text(row.subtype),
            published_url: url,
            delivered_on: text(row.delivered_on),
        }];
    });
    const views = viewRows.flatMap(row => {
        const name = text(row.name);
        if (!name) return [];
        const keys = Array.isArray(row.page_keys) ? row.page_keys.filter((key): key is string => typeof key === 'string') : [];
        return [{ name, page_keys: keys, page_type: text(row.page_type) }];
    });

    const pages = tracked.filter(page => !scope.domain || pageKeyOnDomain(page.page_key, scope.domain));
    const today = ptToday(input.now);
    const span = historySpan(today, tracked.map(page => page.event_date));
    // The UI falls back to the matching published deliverable for undated pages.
    const conversionSpan = historySpan(today, pages.map(page => page.event_date ?? dayText(
        published.find(item => item.delivered_on && normalizeResultUrl(item.published_url) === page.page_key)?.delivered_on,
    )));
    const emptyGsc = { connected: scope.connected, byId: {}, daily: {}, verdicts: {} };
    const pageKeys = pages.map(page => page.page_key);
    const [gsc, ga4Daily, whatConverts, sales] = await Promise.all([
        scope.property && tracked.length
            ? readHistoryDays(admin, input, scope.property, span).then(
                days => readTrackedHistory(admin, days, pages, today),
                () => emptyGsc,
            )
            : emptyGsc,
        readGa4Daily(admin, input, pageKeys, conversionSpan).catch(() => ({})),
        readWhatConverts(admin, input, pageKeys, conversionSpan).catch((): TrackedWhatConverts =>
            ({ syncStatus: 'unavailable', coveredDates: [], daily: {} })),
        readTrackedSales(admin, input, pageKeys, scope.domain).catch(() => undefined),
    ]);
    return {
        newPagePreviewEnabled: newPagePreviewEnabled(input.clientId),
        domain: scope.domain,
        domainNeeded: !scope.domain,
        views,
        tracked,
        published,
        results: { ...gsc, ga4Daily, whatConverts, ...(sales && { sales }) },
        canEdit: input.role !== 'viewer',
    };
}

/** Read one property's eligible days once for all of its tracked URLs. */
export async function readTrackedHistory(
    admin: SearchReportingAdmin,
    dayRows: Record<string, unknown>[],
    pages: TrackedPageRecord[],
    today: string,
): Promise<Omit<TrackedPagesPayload['results'], 'ga4Daily' | 'whatConverts'>> {
    const days = dayRows.flatMap(row => {
        const id = text(row.id);
        const date = dayText(row.data_date);
        if (!id || !date) return [];
        return [{
            id,
            date,
            isIncomplete: row.is_incomplete === true,
            pageLimited: row.page_limited === true,
        }];
    });
    const completeIds = days.filter(day => !day.isIncomplete).map(day => day.id);
    const factRead = completeIds.length === 0
        ? { rows: [] as Record<string, unknown>[], failedGrains: [] as string[] }
        : await readGrainedFacts(admin, {
            dayIds: completeIds,
            grains: ['page'],
            columns: 'day_id, grain, page, clicks, impressions, position, surface',
        });
    const facts = factRead.failedGrains.includes('page') ? [] : factRead.rows.flatMap(row => {
        if (row.grain !== 'page') return [];
        const dayId = text(row.day_id);
        const page = text(row.page);
        const clicks = integer(row.clicks);
        const impressions = integer(row.impressions);
        const position = nonnegativeNumber(row.position);
        if (!dayId || !page || clicks == null || impressions == null || position == null) return [];
        return [{
            dayId,
            page,
            clicks,
            impressions,
            position,
            surface: typeof row.surface === 'string' ? row.surface : null,
        }];
    });

    const verdicts: Record<string, TrackedPageVerdict> = {};
    const daily = factRead.failedGrains.includes('page') ? {} : buildTrackedDaily({
        pageKeys: pages.map(page => page.page_key), days, facts,
    });
    const peerDays = new Map(days.filter(day => !day.isIncomplete && !day.pageLimited).map(day => [day.id, day.date]));
    const organic = facts.flatMap(fact => {
        const date = peerDays.get(fact.dayId);
        if (!date || (fact.surface && fact.surface !== 'organic')) return [];
        const key = normalizeResultUrl(fact.page);
        return key ? [{ ...fact, key, date }] : [];
    });
    for (const page of pages) {
        const window = checkpointWindow(page.event_date, today);
        const peers = window ? organic.filter(row => row.key !== page.page_key &&
            row.date >= window.postStart && row.date <= window.postEnd) : [];
        verdicts[page.page_key] = trackedPageVerdict({
            mode: page.tracking_mode, eventDate: page.event_date, today, daily: daily[page.page_key] ?? [], peers,
        });
    }
    return { connected: true, byId: {}, daily, verdicts };
}

export { normalizeClientDomain };
