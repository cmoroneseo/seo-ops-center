import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import { DB_TO_APP_STATUS } from '@/lib/workspace/client-status-filter';
import { ownerDesign } from '@/lib/dashboard/owner-design';
import { notFound } from 'next/navigation';
import { Geist } from 'next/font/google';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { agencyDashboardEnabled } from '@/lib/agency-dashboard/flags';
import { ownerPilot, selectedPilotClient } from '@/lib/dashboard/owner-pilot';
import { eventSummary } from '@/lib/dashboard/events';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { OrganizationProvider } from '@/components/providers/organization-provider';
import { OwnerReview } from '@/components/approved/OwnerReview';
import '@/app/(dashboard)/experience.css';
import '@/app/(dashboard)/approved.css';
import '@/app/(dashboard)/deliverables-plan.css';
import '@/app/(dashboard)/intelligence.css';
import './review.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Read-only pilot | SEO Ops', robots: { index: false, follow: false } };
const geist = Geist({ subsets: ['latin'], variable: '--font-ops', preload: false });

export default async function Experience({
    searchParams,
}: {
    searchParams: Promise<{ client?: string | string[] }>;
}) {
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const access = ownerPilot(process.env, boot.session);
    if (!access) notFound();

    const directoryEnabled = process.env.SEO_OPS_CLIENT_DIRECTORY === 'true';
    const org = access.organizationId;
    const db = await createUserSupabaseClient();
    const roster = db
        .from('clients')
        .select('id,name,status,setup_scope')
        .eq('organization_id', org);
    const { data, error } = await (deliverablesPlanEnabled()
        ? roster.or('status.eq.active,and(status.in.(onboarding,pending),setup_scope->>mode.eq.deliverables)')
        : roster.eq('status', 'active'))
        .order('status').order('name').order('id');
    if (error || !data?.length)
        return (
            <main className="p-8">
                <p>{error ? 'Could not load clients.' : 'No active clients in this organization.'}</p>
                {directoryEnabled && <a className="mr-4 underline" href="/experience/clients">Browse clients</a>}
                <a href="/dashboard" className="underline">
                    Back to Classic
                </a>
            </main>
        );
    const clients = data.map((row) => ({ id: String(row.id), name: String(row.name), status: DB_TO_APP_STATUS[row.status] }));
    const client = selectedPilotClient(clients, (await searchParams).client);
    if (!client) notFound();
    const scope = data.find(row => row.id === client.id)?.setup_scope;
    const counts = (table: string) =>
        db
            .from(table)
            .select('id', { count: 'exact', head: true })
            .eq('organization_id', org)
            .eq('client_id', client.id);
    const [tasks, linked, deliverables, reports] = await Promise.all([
        counts('tasks').is('parent_task_id', null),
        counts('tasks').is('parent_task_id', null).not('basecamp_todo_id', 'is', null),
        scope?.mode === 'deliverables' ? null : counts('deliverables'),
        db
            .from('reports')
            .select('sections,report_month')
            .eq('organization_id', org)
            .eq('client_id', client.id)
            .order('report_month', { ascending: false })
            .order('updated_at', { ascending: false })
            .limit(12),
    ]);
    const events = reports.data?.map((r) => eventSummary(r.sections, r.report_month)).find(Boolean);
    return (
        <OrganizationProvider
            initial={{ organization: boot.session.organization, memberships: boot.session.memberships }}
        >
            <main className={'ops-preview ops-cobalt ' + geist.variable}>
                <OwnerReview
                    key={client.id}
                    {...access}
                    workLinks={!!ownerDesign(process.env, boot.session)} directoryEnabled={directoryEnabled}
                    chartsEnabled={agencyDashboardEnabled(process.env, org)}
                    clients={clients}
                    client={client}
                    setupScope={scope ?? undefined}
                    tasks={tasks.error ? null : tasks.count}
                    linked={linked.error ? null : linked.count}
                    deliverables={!deliverables || deliverables.error ? null : deliverables.count}
                    events={
                        reports.error
                            ? 'Saved event coverage is unavailable.'
                            : (events ?? 'No saved event coverage in the latest 12 reports.')
                    }
                />
            </main>
        </OrganizationProvider>
    );
}
