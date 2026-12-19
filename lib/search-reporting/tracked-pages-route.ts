import { normalizeShipDate } from '@/lib/search-reporting/proof';
import { normalizeResultUrl } from '@/lib/search-reporting/result-url';
import type { UrlResultsLoadInput, UrlResultsPayload } from './url-results-load';

type ClientAuth =
    | { ok: true; organizationId: string; clientId: string; role: string }
    | { ok: false; status: number; error: string };

type QueryResult = { data: unknown; error: { code?: string; message?: string } | null };

export interface TrackedPagesQuery extends PromiseLike<QueryResult> {
    select(columns: string): TrackedPagesQuery;
    eq(column: string, value: unknown): TrackedPagesQuery;
    order(column: string): TrackedPagesQuery;
    insert(values: unknown): PromiseLike<QueryResult>;
    upsert(values: unknown, options?: { onConflict?: string; ignoreDuplicates?: boolean }): PromiseLike<QueryResult>;
    update(values: unknown): TrackedPagesQuery;
    delete(): TrackedPagesQuery;
    maybeSingle(): PromiseLike<QueryResult>;
    not(column: string, operator: string, value: unknown): TrackedPagesQuery;
}

export interface TrackedPagesAdmin {
    from(table: string): TrackedPagesQuery;
}

export interface TrackedPagesRouteDeps {
    authorize: (clientId: unknown) => Promise<ClientAuth>;
    db: () => TrackedPagesAdmin;
    loadResults: (input: UrlResultsLoadInput) => Promise<UrlResultsPayload>;
    now: () => Date;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const pilotDomain = 'luxurioushvacinc.com';

async function access(req: Request, deps: TrackedPagesRouteDeps) {
    const auth = await deps.authorize(new URL(req.url).searchParams.get('clientId'));
    if (!auth.ok) return null;
    const db = deps.db();
    const { data } = await db.from('clients').select('domain').eq('id', auth.clientId).eq('organization_id', auth.organizationId).maybeSingle();
    const domain = data && typeof data === 'object' && 'domain' in data && typeof data.domain === 'string' ? data.domain.trim() : '';
    const key = normalizeResultUrl(domain.includes('://') ? domain : 'https://' + domain);
    return key?.split('/')[0] === pilotDomain ? { auth, db } : null;
}

export function createTrackedPagesHandler(deps: TrackedPagesRouteDeps) {
    return {
        async GET(req: Request) {
            const scope = await access(req, deps);
            if (!scope) return json({ error: 'Workspace unavailable' }, 404);
            const { auth, db } = scope;
            const [tracked, published, results, views] = await Promise.all([
                db.from('client_tracked_pages').select('page_key,title,page_type,launch_date').eq('client_id', auth.clientId).order('title'),
                db.from('deliverables').select('id,title,subtype,published_url,delivered_on').eq('organization_id', auth.organizationId)
                    .eq('client_id', auth.clientId).eq('status', 'Published').not('published_url', 'is', null).order('delivered_on'),
                deps.loadResults({ organizationId: auth.organizationId, clientId: auth.clientId, now: deps.now(), includeDaily: true }),
                db.from('client_tracked_page_views').select('name,page_keys,page_type').eq('client_id', auth.clientId).order('name'),
            ]);
            if (tracked.error || published.error || views.error) return json({ error: 'Page inventory unavailable' }, 503);
            return json({ views: views.data, tracked: tracked.data, published: published.data, results, canEdit: auth.role !== 'viewer' });
        },
        async POST(req: Request) {
            if (req.headers.get('origin') !== new URL(req.url).origin) return json({}, 403);
            const scope = await access(req, deps);
            if (!scope || scope.auth.role === 'viewer') return json({}, 403);
            const { auth, db } = scope;
            const input = await req.json().catch(() => null) as Record<string, unknown> | null;
            if (input?.action === 'save') {
                const name = typeof input.name === 'string' ? input.name.trim() : '';
                const keys = input.keys;
                if (!name || name.length > 80 || !Array.isArray(keys) || keys.length > 4 ||
                    !keys.every(key => typeof key === 'string' && key.startsWith(pilotDomain + '/')) ||
                    !['All pages', 'Service page', 'City page', 'Blog post', 'Other'].includes(String(input.type))) return json({}, 400);
                const { error } = await db.from('client_tracked_page_views').insert({
                    client_id: auth.clientId, name, page_keys: keys, page_type: input.type,
                });
                return json({}, error?.code === '23505' ? 409 : error ? 503 : 200);
            }
            if (input?.action === 'set_date' && typeof input.key === 'string') {
                const launchDate = input.launchDate === null ? null : normalizeShipDate(typeof input.launchDate === 'string' ? input.launchDate : null);
                if (!input.key.trim() || (input.launchDate !== null && !launchDate)) return json({}, 400);
                const { data, error } = await db.from('client_tracked_pages').update({ launch_date: launchDate })
                    .eq('client_id', auth.clientId).eq('page_key', input.key).select('page_key').maybeSingle();
                if (error) return json({}, 503);
                return json({}, data ? 200 : 404);
            }
            if (input?.action === 'remove' && typeof input.key === 'string') {
                const { error } = await db.from('client_tracked_pages').delete().eq('client_id', auth.clientId).eq('page_key', input.key);
                return json({}, error ? 503 : 200);
            }
            if (input?.action !== 'add' || typeof input.id !== 'string') return json({}, 400);
            const { data } = await db.from('deliverables').select('title,subtype,published_url').eq('id', input.id)
                .eq('organization_id', auth.organizationId).eq('client_id', auth.clientId).eq('status', 'Published').maybeSingle();
            const row = data && typeof data === 'object' ? data as { title?: unknown; subtype?: unknown; published_url?: unknown } : null;
            const key = normalizeResultUrl(typeof row?.published_url === 'string' ? row.published_url : null);
            if (!row || key?.split('/')[0] !== pilotDomain) return json({}, 422);
            const types: Record<string, string> = { city_page: 'City page', service_page: 'Service page', blog: 'Blog post' };
            const { error } = await db.from('client_tracked_pages').upsert({
                client_id: auth.clientId, page_key: key,
                title: row.title, page_type: types[String(row.subtype)] ?? 'Other',
            }, { onConflict: 'client_id,page_key', ignoreDuplicates: true });
            return json({}, error ? 503 : 200);
        },
    };
}
