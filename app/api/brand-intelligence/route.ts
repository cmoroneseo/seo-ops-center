import { cookies } from 'next/headers';
import { z } from 'zod';
import { load } from 'cheerio';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerDesignExperience, OWNER_DESIGN_COOKIE } from '@/lib/dashboard/owner-design';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { createAdminClient } from '@/lib/supabase/admin';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { configuredSiteScope } from '@/lib/site-inventory/url';
import { safeSiteFetch } from '@/lib/site-inventory/safe-fetch';
import { applyChange, change, type Entry } from '@/lib/dashboard/brand-intelligence';

export const dynamic = 'force-dynamic';

async function access(req: Request) {
    const id = new URL(req.url).searchParams.get('client');
    if (!z.uuid().safeParse(id).success) return null;
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') return null;
    const owner = ownerPilot(process.env, boot.session);
    const design = ownerDesignExperience(process.env, boot.session, (await cookies()).get(OWNER_DESIGN_COOKIE)?.value);
    if (!owner || design.experience?.organizationId !== owner.organizationId) return null;
    const db = await createUserSupabaseClient();
    const { data } = await db.from('clients').select('id,domain').eq('organization_id',owner.organizationId).eq('id',id).maybeSingle();
    if (!data) return null;
    return { domain: data.domain, scope: { organization_id: owner.organizationId, client_id: data.id, owner_id: owner.userId } };
}

const preview = process.env.VERCEL_ENV === 'preview';
const fail = (status: number) => new Response(null, {status});
async function profile(scope: Record<string,string>) {
    return createAdminClient().from('owner_brand_profiles').select('entries,revision').match(scope).maybeSingle();
}

export async function GET(req: Request) {
    const auth = await access(req);
    if (!auth) return fail(404);
    if (preview) return Response.json({ preview, entries: [], revision: 0 });
    const { data, error } = await profile(auth.scope);
    if (error) return fail(503);
    return Response.json(data ?? { entries: [], revision: 0 }, {headers:{'Cache-Control':'private, no-store'}});
}

export async function POST(req: Request) {
    if (req.headers.get('origin') !== new URL(req.url).origin || req.headers.get('content-type') !== 'application/json') return fail(403);
    const auth = await access(req);
    if (!auth) return fail(404);
    const body = await req.json().catch(() => null);
    if (body?.action === 'website' && auth.domain) {
        try {
            const url = /^https?:\/\//i.test(auth.domain) ? auth.domain : 'https://' + auth.domain;
            const page = await safeSiteFetch(url, configuredSiteScope(url));
            if (page.status !== 200 || !page.headers['content-type']?.includes('text/html')) return fail(422);
            const $ = load(page.body.toString());
            $('script,style,nav,footer,form,iframe,[hidden],[class*="review"],[class*="testimonial"]').remove();
            const text = $('h1,h2,p').map((_,el) => $(el).text().trim()).get().join('\n').slice(0,30000);
            return Response.json({ text, source: page.finalUrl });
        } catch { return fail(422); }
    }
    if (preview) return fail(403);
    const parsed = change.safeParse(body);
    if (!parsed.success || !Number.isSafeInteger(body.revision)) return fail(400);
    const {data,error} = await profile(auth.scope);
    if (error) return fail(503);
    if ((data?.revision ?? 0) !== body.revision) return fail(409);
    let entries: Entry[];
    try { entries = applyChange(data?.entries ?? [], parsed.data, auth.scope.owner_id, new Date().toISOString()); }
    catch { return fail(422); }
    const revision = body.revision + 1;
    const table = createAdminClient().from('owner_brand_profiles');
    const result = await (data ? table.update({entries,revision}).match(auth.scope).eq('revision',body.revision)
        : table.insert({...auth.scope,entries,revision})).select('revision').maybeSingle();
    if (result.error && result.error.code !== '23505') return fail(503);
    return result.data ? Response.json({entries,revision}) : fail(409);
}
