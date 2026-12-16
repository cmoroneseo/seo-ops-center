import { createUserSupabaseClient } from '@/lib/supabase/server';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { OWNER_DESIGN_COOKIE, ownerDesignExperience } from '@/lib/dashboard/owner-design';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { OwnerAccess } from '@/components/approved/OwnerAccess';
import { contentByMonth } from '@/lib/seo-ops-logic';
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
    const now = new Date();
    const fromMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    const [{ data, error }, content] = await Promise.all([
        db.from('clients')
            .select('id,name,domain,launch_date,seo_hours,blogs_due_per_month,project:custom_fields->>basecamp_project_id')
            .eq('organization_id', owner.organizationId).order('name'),
        db.from('deliverables').select('client_id,month,title,generated_by')
            .eq('organization_id', owner.organizationId).eq('type', 'Content').gte('month', fromMonth),
    ]);
    const scheduled = content.error ? null : contentByMonth(content.data);
    const accounts = error ? null : data.map(row => ({ ...row, scheduled: scheduled && (scheduled[row.id] ?? {}) }));
    return <OwnerAccess {...owner}>
        <Activation accounts={accounts} organizationId={owner.organizationId} initialName={typeof client === 'string' ? client.slice(0, 100) : ''} />
    </OwnerAccess>;
}
