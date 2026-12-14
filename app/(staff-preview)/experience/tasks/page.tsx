import { ownerDesign } from '@/lib/dashboard/owner-design';
import { notFound } from 'next/navigation';
import { Geist } from 'next/font/google';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerPilot, selectedPilotClient } from '@/lib/dashboard/owner-pilot';
import { pilotTasks, type PilotTaskRow } from '@/lib/dashboard/task-pilot';
import { readPages } from '@/lib/deliverables-timeline/paged-read';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { OrganizationProvider } from '@/components/providers/organization-provider';
import { OwnerAccess } from '@/components/approved/OwnerAccess';
import { taskWorkspace } from '@/lib/dashboard/task-workspace';
import { OwnerTaskWorkspace } from '@/components/approved/OwnerTaskWorkspace';
import { TaskPilot } from '@/components/approved/TaskPilot';
import '@/app/(dashboard)/experience.css';
import '@/app/(dashboard)/approved.css';
import '../review.css';
import '../clients/directory.css';
import './tasks.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Tasks | SEO Ops', robots: { index: false, follow: false } };
const geist = Geist({ subsets: ['latin'], variable: '--font-ops', preload: false });

async function loadTasks(org: string) {
    const db = await createUserSupabaseClient();
    type Member = { user_id: string; user: { full_name: string | null; email: string } | null };
    const [rows, clients, members] = await Promise.all([
        readPages<PilotTaskRow>((from, to) => db.from('tasks')
            .select(`id,organization_id,client_id,title,status,assignee_ids,parent_task_id,due_date,
                blocked_reason,status_history,deliverable_id,
                deliverable:deliverables!deliverable_id(id,organization_id,client_id,title,status)`)
            .eq('organization_id', org).is('parent_task_id', null)
            .order('sort_order').order('created_at', { ascending: false }).order('id')
            .range(from, to).returns<PilotTaskRow[]>()),
        readPages<{ id: string; name: string }>((from, to) => db.from('clients')
            .select('id,name').eq('organization_id', org).order('name').order('id').range(from, to)),
        readPages<Member>((from, to) => db.from('organization_members')
            .select('user_id,user:users(full_name,email)').eq('organization_id', org)
            .order('id').range(from, to).returns<Member[]>()),
    ]);
    const names = new Map(members.map(m => [m.user_id, m.user?.full_name || m.user?.email || 'Unknown member']));
    return { clients, tasks: pilotTasks(rows, org, new Map(clients.map(c => [c.id, c.name])), names) };
}

export default async function Tasks({ searchParams }: { searchParams: Promise<{ client?: string | string[] }> }) {
    if (process.env.SEO_OPS_CLIENT_DIRECTORY !== 'true' || process.env.SEO_OPS_TASK_PILOT !== 'true') notFound();
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const access = ownerPilot(process.env, boot.session);
    if (!access) notFound();
    const workspace = taskWorkspace(process.env, boot.session);
    const data = await loadTasks(access.organizationId).catch(() => null);
    const { client } = await searchParams;
    if (data && client !== undefined && !selectedPilotClient(data.clients, client)) notFound();
    const selected = typeof client === 'string' ? client : '';
    return (
        <OrganizationProvider initial={{ organization: boot.session.organization, memberships: boot.session.memberships }}>
            <OwnerAccess {...access}>
                <main className={'ops-preview ops-cobalt ' + geist.variable}>
                    {workspace && data
                        ? <OwnerTaskWorkspace workLinks={!!ownerDesign(process.env, boot.session)} key={selected} data={data} initialClient={selected} {...workspace} />
                        : <TaskPilot key={selected} data={data} initialClient={selected} userId={access.userId} />}
                </main>
            </OwnerAccess>
        </OrganizationProvider>
    );
}
