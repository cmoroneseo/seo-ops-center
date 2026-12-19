import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeResultUrl } from '@/lib/search-reporting/result-url';
import { loadUrlResults } from '@/lib/search-reporting/url-results-load';

const json = (body: unknown, status = 200) => Response.json(body, {status, headers:{'Cache-Control':'private, no-store'}});
const pilotDomain = 'luxurioushvacinc.com';
async function access(req: Request) {
    const auth = await requireClientOrgMember(new URL(req.url).searchParams.get('clientId'));
    if (!auth.ok) return null;
    const db = createAdminClient();
    const {data} = await db.from('clients').select('domain').eq('id',auth.clientId).eq('organization_id',auth.organizationId).maybeSingle();
    const domain = data?.domain?.trim() ?? '';
    const key = normalizeResultUrl(domain.includes('://') ? domain : 'https://' + domain);
    return key?.split('/')[0] === pilotDomain ? {auth, db} : null;
}

export async function GET(req: Request) {
    const scope = await access(req);
    if (!scope) return json({error:'Workspace unavailable'},404);
    const {auth, db} = scope;
    const [tracked, published, results, views] = await Promise.all([
        db.from('client_tracked_pages').select('page_key,title,page_type').eq('client_id',auth.clientId).order('title'),
        db.from('deliverables').select('id,title,subtype,published_url,delivered_on').eq('organization_id',auth.organizationId)
            .eq('client_id',auth.clientId).eq('status','Published').not('published_url','is',null).order('delivered_on'),
        loadUrlResults({...auth,now:new Date(),includeDaily:true}),
        db.from('client_tracked_page_views').select('name,page_keys,page_type').eq('client_id',auth.clientId).order('name'),
    ]);
    if (tracked.error || published.error || views.error) return json({error:'Page inventory unavailable'},503);
    return json({views:views.data, tracked:tracked.data, published:published.data, results, canEdit:auth.role !== 'viewer'});
}

export async function POST(req: Request) {
    if (req.headers.get('origin') !== new URL(req.url).origin) return json({},403);
    const scope = await access(req);
    if (!scope || scope.auth.role === 'viewer') return json({},403);
    const {auth, db} = scope;
    const input = await req.json().catch(() => null);
    if (input?.action === 'save') {
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        const keys = input.keys;
        if (!name || name.length > 80 || !Array.isArray(keys) || keys.length > 4 ||
            !keys.every(key => typeof key === 'string' && key.startsWith(pilotDomain + '/')) ||
            !['All pages','Service page','City page','Blog post','Other'].includes(input.type)) return json({},400);
        const {error} = await db.from('client_tracked_page_views').insert({client_id:auth.clientId,name,
            page_keys:keys,page_type:input.type});
        return json({},error?.code === '23505' ? 409 : error ? 503 : 200);
    }
    if (input?.action === 'remove' && typeof input.key === 'string') {
        const {error} = await db.from('client_tracked_pages').delete().eq('client_id',auth.clientId).eq('page_key',input.key);
        return json({},error ? 503 : 200);
    }
    if (input?.action !== 'add' || typeof input.id !== 'string') return json({},400);
    const {data} = await db.from('deliverables').select('title,subtype,published_url').eq('id',input.id)
        .eq('organization_id',auth.organizationId).eq('client_id',auth.clientId).eq('status','Published').maybeSingle();
    const key = normalizeResultUrl(data?.published_url);
    if (!data || key?.split('/')[0] !== pilotDomain) return json({},422);
    const types:Record<string,string> = {city_page:'City page',service_page:'Service page',blog:'Blog post'};
    const {error} = await db.from('client_tracked_pages').upsert({client_id:auth.clientId,page_key:key,
        title:data.title,page_type:types[data.subtype] ?? 'Other'}, {onConflict:'client_id,page_key',ignoreDuplicates:true});
    return json({},error ? 503 : 200);
}
