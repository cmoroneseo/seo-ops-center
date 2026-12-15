import { Workflow } from './Workflow';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { OWNER_DESIGN_COOKIE, ownerDesignExperience } from '@/lib/dashboard/owner-design';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { activeCoverageFilter, sourceCheck, workWeek } from '@/lib/dashboard/centers';
import { Centers } from './Centers';

export default async function Page({
    searchParams,
}: {
    searchParams: Promise<{ view?: string; subject?: string; entry?: string }>;
}) {
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const owner = ownerPilot(process.env, boot.session);
    const design = ownerDesignExperience(
        process.env,
        boot.session,
        (await cookies()).get(OWNER_DESIGN_COOKIE)?.value,
    );
    if (!owner || design.experience?.organizationId !== owner.organizationId) notFound();
    const db = await createUserSupabaseClient();
    const now = new Date();
    const week = workWeek(now);
    const { view, subject, entry } = await searchParams;
    if (view === 'audit' || view === 'checkin' || view === 'event' || view === 'ai') {
        return <Workflow view={view} subject={subject} entry={entry} owner={owner} week={week} />;
    }
    const measurement = view === 'measurement';
    if (measurement) {
        const { data, count, error } = await createAdminClient()
            .from('client_search_coverage')
            .select(
                'client_id,client_name,ga4_sync_status,gsc_sync_status,ga4_last_success_at,gsc_last_success_at',
                { count: 'exact' },
            )
            .match(activeCoverageFilter(owner.organizationId))
            .order('client_name')
            .order('client_id');
        const clients =
            error || !data || data.length !== count
                ? null
                : data.map((r) => ({
                      id: r.client_id,
                      name: r.client_name,
                      ga: sourceCheck(r.ga4_sync_status, r.ga4_last_success_at, now.getTime()),
                      gsc: sourceCheck(r.gsc_sync_status, r.gsc_last_success_at, now.getTime()),
                  }));
        return <Centers key="measurement" clients={clients} week={week} />;
    }
    const { data, error, count } = await db
        .from('time_logs')
        .select(
            'id,date,hours,client_id,clients(name),users!time_logs_user_id_fkey(full_name),tasks(title,client_id,organization_id,basecamp_todo_id)',
            { count: 'exact' },
        )
        .eq('organization_id', owner.organizationId)
        .eq('status', 'logged')
        .eq('import_status', 'mapped')
        .gte('date', week[0])
        .lte('date', week[6])
        .order('date', { ascending: false })
        .order('id');
    const logs =
        error || !data || data.length !== count
            ? null
            : data.map((r) => {
                  const task = [r.tasks].flat()[0];
                  const valid =
                      task && task.client_id === r.client_id && task.organization_id === owner.organizationId;
                  return {
                      clientId: r.client_id,
                      id: r.id,
                      date: r.date,
                      hours: Number(r.hours),
                      client: [r.clients].flat()[0]?.name ?? 'Unavailable',
                      member: [r.users].flat()[0]?.full_name ?? 'Unknown member',
                      title: valid ? task.title : 'No matching task',
                      linked: !!(valid && task.basecamp_todo_id),
                  };
              });
    return <Centers key="operations" logs={logs} week={week} />;
}
