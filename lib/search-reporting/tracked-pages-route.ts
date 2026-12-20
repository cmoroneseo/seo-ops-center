import { normalizeShipDate } from './proof';
import type { SearchQuery, SearchReportingAdmin } from './load';
import {
    PAGE_TYPES,
    beforeAfterWindows,
    isMeasurementWindow,
    isPageType,
    isTrackingMode,
    normalizeTrackedUrl,
    pageKeyOnDomain,
    type TrackingMode,
} from './tracked-pages';
import {
    loadClientDomainScope,
    loadTrackedPageQueries,
    loadTrackedPages,
    type TrackedPagesLoadInput,
    type TrackedPagesPayload,
} from './tracked-pages-load';

type ClientAuth =
    | { ok: true; organizationId: string; clientId: string; role: string }
    | { ok: false; status: number; error: string };

type WriteResult = PromiseLike<{ error: { message?: string; code?: string } | null }>;

interface FilterWrite extends WriteResult {
    eq(column: string, value: unknown): FilterWrite;
}

interface TrackedPagesTable {
    select(columns: string): SearchQuery;
    insert(values: unknown): WriteResult;
    upsert(values: unknown, options?: { onConflict?: string; ignoreDuplicates?: boolean }): WriteResult;
    update(values: unknown): FilterWrite;
    delete(): FilterWrite;
}

export interface TrackedPagesDb extends SearchReportingAdmin {
    from(table: string): TrackedPagesTable;
}

export interface TrackedPagesRouteDeps {
    authorize: (clientId: unknown) => Promise<ClientAuth>;
    load: (input: TrackedPagesLoadInput) => Promise<TrackedPagesPayload>;
    admin: () => TrackedPagesDb;
    now: () => Date;
}

const DELIVERABLE_PAGE_TYPES: Record<string, string> = { city_page: 'City page', service_page: 'Service page', blog: 'Blog post' };
const SAVED_VIEW_TYPES = ['All pages', ...PAGE_TYPES] as const;

function json(body: unknown, status = 200) {
    return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function originOk(request: Request): boolean {
    return request.headers.get('origin') === new URL(request.url).origin;
}

function eventDateOf(value: unknown): string | null {
    if (value == null || value === '') return null;
    return typeof value === 'string' ? normalizeShipDate(value) : null;
}

export function createTrackedPageQueriesHandler(deps: Pick<TrackedPagesRouteDeps, 'authorize' | 'admin'>) {
    return async function GET(request: Request) {
        const params = new URL(request.url).searchParams;
        const auth = await deps.authorize(params.get('clientId'));
        if (!auth.ok) return json({ error: 'Workspace unavailable' }, 404);
        const key = params.get('key');
        const mode = params.get('mode');
        const date = params.get('date');
        const days = Number(params.get('window'));
        if (!key?.trim() || !isTrackingMode(mode) || !isMeasurementWindow(days) || !date || normalizeShipDate(date) !== date) {
            return json({ error: 'Invalid page or measurement window' }, 400);
        }
        const windows = beforeAfterWindows(date, days);
        if (!windows) return json({}, 400);

        try {
            const db = deps.admin();
            const { organizationId, clientId } = auth;
            const { domain, property } = await loadClientDomainScope(db, organizationId, clientId);
            if (!pageKeyOnDomain(key, domain)) return json({ error: 'Page outside client domain' }, 422);
            const tracked = await db.from('client_tracked_pages').select('page_key')
                .eq('client_id', clientId).eq('page_key', key).maybeSingle();
            if (tracked.error) throw new Error('Unable to read tracked page');
            if (!tracked.data) return json({ error: 'Page unavailable' }, 404);
            return json(await loadTrackedPageQueries(db, { organizationId, clientId, property, key, mode, windows }));
        } catch {
            return json({ error: 'Page queries unavailable' }, 503);
        }
    };
}

export function createTrackedPagesHandler(deps: TrackedPagesRouteDeps) {
    async function scopeFor(request: Request) {
        const auth = await deps.authorize(new URL(request.url).searchParams.get('clientId'));
        if (!auth.ok) return null;
        const db = deps.admin();
        const scope = await loadClientDomainScope(db, auth.organizationId, auth.clientId);
        return { auth, db, scope };
    }

    return {
        async GET(request: Request) {
            const scoped = await scopeFor(request);
            if (!scoped) return json({ error: 'Workspace unavailable' }, 404);
            try {
                const payload = await deps.load({
                    organizationId: scoped.auth.organizationId,
                    clientId: scoped.auth.clientId,
                    role: scoped.auth.role,
                    now: deps.now(),
                });
                return json(payload);
            } catch {
                return json({ error: 'Page inventory unavailable' }, 503);
            }
        },

        async POST(request: Request) {
            if (!originOk(request)) return json({}, 403);
            const scoped = await scopeFor(request);
            if (!scoped || scoped.auth.role === 'viewer') return json({}, 403);
            const { auth, db, scope } = scoped;
            const input = await request.json().catch(() => null) as Record<string, unknown> | null;
            if (!input) return json({}, 400);

            if (input.action === 'save') {
                if (!scope.domain) return json({ error: 'Client domain needed' }, 422);
                const name = typeof input.name === 'string' ? input.name.trim() : '';
                const keys = input.keys;
                if (!name || name.length > 80 || !Array.isArray(keys) || keys.length > 4 ||
                    !keys.every(key => typeof key === 'string' && pageKeyOnDomain(key, scope.domain)) ||
                    !(SAVED_VIEW_TYPES as readonly string[]).includes(String(input.type))) {
                    return json({}, 400);
                }
                const { error } = await db.from('client_tracked_page_views').insert({
                    client_id: auth.clientId,
                    name,
                    page_keys: keys,
                    page_type: input.type,
                });
                return json({}, error?.code === '23505' ? 409 : error ? 503 : 200);
            }

            if (input.action === 'remove' && typeof input.key === 'string') {
                const { error } = await db.from('client_tracked_pages').delete()
                    .eq('client_id', auth.clientId)
                    .eq('page_key', input.key);
                return json({}, error ? 503 : 200);
            }

            if (input.action === 'set_date' && typeof input.key === 'string') {
                if (!scope.domain) return json({ error: 'Client domain needed' }, 422);
                if (!pageKeyOnDomain(input.key, scope.domain)) return json({}, 422);
                const launchDate = input.launchDate === null ? null : eventDateOf(input.launchDate);
                if (!input.key.trim() || (input.launchDate !== null && !launchDate)) return json({}, 400);
                const { error } = await db.from('client_tracked_pages').update({
                    launch_date: launchDate,
                }).eq('client_id', auth.clientId).eq('page_key', input.key);
                return json({}, error ? 503 : 200);
            }

            if (input.action === 'edit' && typeof input.key === 'string') {
                if (!scope.domain) return json({ error: 'Client domain needed' }, 422);
                if (!pageKeyOnDomain(input.key, scope.domain)) return json({}, 422);
                const patch: Record<string, unknown> = {};
                if ('pageType' in input) {
                    if (!isPageType(input.pageType)) return json({}, 400);
                    patch.page_type = input.pageType;
                }
                if ('trackingMode' in input) {
                    if (!isTrackingMode(input.trackingMode)) return json({}, 400);
                    const eventDate = eventDateOf(input.eventDate);
                    if (input.eventDate && !eventDate) return json({}, 400);
                    patch.tracking_mode = input.trackingMode;
                    patch.event_date = eventDate;
                    if (input.trackingMode === 'launch') patch.launch_date = eventDate;
                }
                if (!Object.keys(patch).length) return json({}, 400);
                const { error } = await db.from('client_tracked_pages').update(patch)
                    .eq('client_id', auth.clientId).eq('page_key', input.key);
                return json({}, error ? 503 : 200);
            }

            if (input.action === 'add-url') {
                const key = normalizeTrackedUrl(typeof input.url === 'string' ? input.url : null);
                // A client can lose its domain and GSC property after attribution. Only
                // the Leads action may substitute a verified, already-attributed key.
                if (!scope.domain) {
                    if (!key || input.leadPageKey !== key) return json({ error: 'Client domain needed' }, 422);
                    const profile = await db.from('client_whatconverts_profiles').select('profile_id')
                        .eq('organization_id', auth.organizationId).eq('client_id', auth.clientId)
                        .eq('sync_status', 'ok').maybeSingle();
                    if (profile.error) return json({}, 503);
                    const profileId = (profile.data as { profile_id: number } | null)?.profile_id;
                    if (!profileId) return json({}, 422);
                    const lead = await db.from('whatconverts_leads').select('page_key')
                        .eq('organization_id', auth.organizationId).eq('client_id', auth.clientId)
                        // Same organic-only landing-page proof as Tracked Pages Calls & Forms.
                        .eq('profile_id', profileId).eq('page_key', key).eq('channel_bucket', 'organic')
                        .eq('spam', false).eq('duplicate', false).range(0, 0);
                    if (lead.error) return json({}, 503);
                    if (!lead.data?.length) return json({}, 422);
                }
                const title = typeof input.title === 'string' ? input.title.trim() : '';
                const pageType = isPageType(input.pageType) ? input.pageType : null;
                const trackingMode: TrackingMode = isTrackingMode(input.trackingMode) ? input.trackingMode : 'optimization';
                const eventDate = eventDateOf(input.eventDate);
                if (!key || (scope.domain && !pageKeyOnDomain(key, scope.domain)) || !title || title.length > 200 || !pageType || !eventDate) {
                    return json({}, 422);
                }
                const { error } = await db.from('client_tracked_pages').upsert({
                    client_id: auth.clientId,
                    page_key: key,
                    title,
                    page_type: pageType,
                    tracking_mode: trackingMode,
                    event_date: eventDate,
                    launch_date: trackingMode === 'launch' ? eventDate : null,
                }, { onConflict: 'client_id,page_key', ignoreDuplicates: true });
                return json({}, error ? 503 : 200);
            }

            if (input.action !== 'add' || typeof input.id !== 'string') return json({}, 400);
            if (!scope.domain) return json({ error: 'Client domain needed' }, 422);
            const { data } = await db.from('deliverables')
                .select('title,subtype,published_url,delivered_on')
                .eq('id', input.id)
                .eq('organization_id', auth.organizationId)
                .eq('client_id', auth.clientId)
                .eq('status', 'Published')
                .maybeSingle();
            const row = data && typeof data === 'object' ? data as {
                title?: unknown;
                subtype?: unknown;
                published_url?: unknown;
                delivered_on?: unknown;
            } : null;
            const key = normalizeTrackedUrl(typeof row?.published_url === 'string' ? row.published_url : null);
            if (!row || !key || !pageKeyOnDomain(key, scope.domain) || typeof row.title !== 'string') return json({}, 422);
            const trackingMode: TrackingMode = isTrackingMode(input.trackingMode) ? input.trackingMode : 'launch';
            const eventDate = eventDateOf(input.eventDate) ?? eventDateOf(row.delivered_on);
            const { error } = await db.from('client_tracked_pages').upsert({
                client_id: auth.clientId,
                page_key: key,
                title: row.title,
                page_type: DELIVERABLE_PAGE_TYPES[typeof row.subtype === 'string' ? row.subtype : ''] ?? 'Other',
                tracking_mode: trackingMode,
                event_date: eventDate,
                launch_date: trackingMode === 'launch' ? eventDate : null,
            }, { onConflict: 'client_id,page_key', ignoreDuplicates: true });
            return json({}, error ? 503 : 200);
        },
    };
}

export { loadTrackedPages };
