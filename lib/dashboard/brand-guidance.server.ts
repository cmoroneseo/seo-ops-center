import 'server-only';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerDesignExperience, OWNER_DESIGN_COOKIE } from '@/lib/dashboard/owner-design';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { createAdminClient } from '@/lib/supabase/admin';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { approvedEntries, type ApprovedGuidance } from './brand-intelligence';
export type { ApprovedGuidance } from './brand-intelligence';

export async function brandAccess(id: string | null) {
    if (!z.uuid().safeParse(id).success) return null;
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') return null;
    const owner = ownerPilot(process.env, boot.session);
    const design = ownerDesignExperience(process.env, boot.session, (await cookies()).get(OWNER_DESIGN_COOKIE)?.value);
    if (!owner || design.experience?.organizationId !== owner.organizationId) return null;
    const db = await createUserSupabaseClient();
    const { data } = await db.from('clients').select('id,domain,name').eq('organization_id',owner.organizationId).eq('id',id).maybeSingle();
    if (!data) return null;
    const reviewPilot = data.name.trim().toLowerCase() === 'total comfort' &&
        (await db.from('clients').select('id').eq('organization_id', owner.organizationId)
            .ilike('name', 'Total Comfort').maybeSingle()).data?.id === data.id;
    return { reviewPilot, domain: data.domain, scope: { organization_id: owner.organizationId, client_id: data.id, owner_id: owner.userId } };
}

export async function readBrandProfile(scope: Record<string,string>) {
    return createAdminClient().from('owner_brand_profiles').select('entries,revision').match(scope).maybeSingle();
}

export async function loadApprovedGuidance(clientId: string): Promise<ApprovedGuidance> {
    const auth = await brandAccess(clientId);
    if (!auth) throw Error('Client unavailable');
    if (process.env.VERCEL_ENV === 'preview') return { entries: [], revision: 0 };
    const { data, error } = await readBrandProfile(auth.scope);
    if (error) throw Error('Could not load client guidance');
    if (!data) return { entries: [], revision: 0 };
    return { revision: data.revision, entries: approvedEntries(data.entries) };
}
