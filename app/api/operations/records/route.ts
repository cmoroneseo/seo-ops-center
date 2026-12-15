import { cookies } from 'next/headers';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerDesignExperience, OWNER_DESIGN_COOKIE } from '@/lib/dashboard/owner-design';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { createAdminClient } from '@/lib/supabase/admin';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { recordInput } from '@/lib/dashboard/center-records';
import { z } from 'zod';

async function access() {
    if (process.env.VERCEL_ENV === 'preview') return null;
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') return null;
    const owner = ownerPilot(process.env, boot.session);
    const design = ownerDesignExperience(
        process.env,
        boot.session,
        (await cookies()).get(OWNER_DESIGN_COOKIE)?.value,
    );
    return owner && design.experience?.organizationId === owner.organizationId ? owner : null;
}
const fail = (status: number) => new Response(null, { status });
export async function GET(req: Request) {
    const owner = await access();
    if (!owner) return fail(404);
    const params = new URL(req.url).searchParams;
    const kind = z.enum(['audit', 'event', 'checkin']).safeParse(params.get('kind'));
    const subject = z.uuid().safeParse(params.get('subject'));
    if (!kind.success || !subject.success) return fail(400);
    const { data, error, count } = await createAdminClient()
        .from('owner_operations_records')
        .select('record_key,body,revision,created_at', { count: 'exact' })
        .eq('organization_id', owner.organizationId)
        .eq('owner_id', owner.userId)
        .eq('kind', kind.data)
        .eq('subject_id', subject.data)
        .order('created_at', { ascending: false });
    if (error || !data || data.length !== count) return fail(503);
    return Response.json(
        data.map((r) => ({
            kind: kind.data,
            subject: subject.data,
            key: r.record_key,
            body: r.body,
            revision: r.revision,
            createdAt: r.created_at,
        })),
        { headers: { 'Cache-Control': 'private, no-store' } },
    );
}

export async function POST(req: Request) {
    if (
        req.headers.get('origin') !== new URL(req.url).origin ||
        req.headers.get('content-type') !== 'application/json'
    )
        return fail(403);
    const owner = await access();
    if (!owner) return fail(404);
    const parsed = recordInput.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail(400);
    const { kind, subject, key, body, revision } = parsed.data;
    const db = await createUserSupabaseClient();
    async function belongs(table: string, id: string) {
        const { data, error } = await db
            .from(table)
            .select('id')
            .eq('organization_id', owner!.organizationId)
            .eq(table === 'organization_members' ? 'user_id' : 'id', id)
            .maybeSingle();
        return !error && !!data;
    }
    if (!(await belongs(kind === 'checkin' ? 'organization_members' : 'clients', subject))) return fail(404);
    if (parsed.data.kind === 'event' && !(await belongs('organization_members', parsed.data.body.assignee)))
        return fail(404);
    if (kind === 'audit' && key !== 'onboarding') {
        const { data } = await db
            .from('time_logs')
            .select('id')
            .eq('organization_id', owner.organizationId)
            .eq('client_id', subject)
            .eq('id', key)
            .maybeSingle();
        if (!data) return fail(404);
    }
    const { error } = await createAdminClient()
        .from('owner_operations_records')
        .insert({
            organization_id: owner.organizationId,
            owner_id: owner.userId,
            kind,
            subject_id: subject,
            record_key: key,
            revision: revision + 1,
            body,
        });
    return error ? fail(error.code === '23505' ? 409 : 503) : new Response(null, { status: 201 });
}
