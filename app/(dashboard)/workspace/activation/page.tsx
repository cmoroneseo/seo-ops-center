import { createUserSupabaseClient } from '@/lib/supabase/server';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { OWNER_DESIGN_COOKIE, ownerDesignExperience } from '@/lib/dashboard/owner-design';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { OwnerAccess } from '@/components/approved/OwnerAccess';
import { Activation } from './Activation';

export default async function Page({ searchParams }: {
    searchParams: Promise<{ client?: string }>
}) {
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const owner = ownerPilot(process.env, boot.session);
    const design = ownerDesignExperience(process.env, boot.session,
        (await cookies()).get(OWNER_DESIGN_COOKIE)?.value);
    if (!owner || design.experience?.organizationId !== owner.organizationId) notFound();
    const { client } = await searchParams;
    const db = await createUserSupabaseClient();
    const { data, error } = await db.from('clients')
        .select('id,name,domain,launch_date,seo_hours,blogs_due_per_month,project:custom_fields->>basecamp_project_id')
        .eq('organization_id', owner.organizationId).order('name');
    return <OwnerAccess {...owner}>
        <Activation accounts={error ? null : data} organizationId={owner.organizationId} initialName={typeof client === 'string' ? client.slice(0, 100) : ''} />
    </OwnerAccess>;
}
