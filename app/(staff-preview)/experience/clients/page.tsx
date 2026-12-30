import { ownerOperations } from '@/lib/dashboard/task-workspace';
import { notFound } from 'next/navigation';
import { Geist } from 'next/font/google';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { directoryClients, type DirectoryRow } from '@/lib/dashboard/client-directory';
import { readPages } from '@/lib/deliverables-timeline/paged-read';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { OrganizationProvider } from '@/components/providers/organization-provider';
import { OwnerAccess } from '@/components/approved/OwnerAccess';
import { ClientDirectory } from '@/components/approved/ClientDirectory';
import '@/app/(dashboard)/experience.css';
import '@/app/(dashboard)/approved.css';
import '../review.css';
import './directory.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Clients | SEO Ops', robots: { index: false, follow: false } };
const geist = Geist({ subsets: ['latin'], variable: '--font-ops', preload: false });

async function loadClients(org: string, userId: string) {
    const db = await createUserSupabaseClient();
    type Member = { user_id: string; user: { full_name: string | null; email: string } | null };
    const [rows, members] = await Promise.all([
        readPages<DirectoryRow>((from, to) => db.from('clients')
            .select('id,name,domain,status,account_manager_id,account_manager_name,tier,engagement_model,setup_scope')
            .eq('organization_id', org).order('name').order('id').range(from, to)),
        readPages<Member>((from, to) => db.from('organization_members')
            .select('user_id,user:users(full_name,email)').eq('organization_id', org)
            .order('id').range(from, to).returns<Member[]>()),
    ]);
    return directoryClients(rows, members.flatMap(({ user_id, user }) => user ? [{
        id: user_id, name: user.full_name || user.email, email: user.email,
    }] : []), userId);
}

export default async function Clients() {
    if (process.env.SEO_OPS_CLIENT_DIRECTORY !== 'true') notFound();
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const access = ownerPilot(process.env, boot.session);
    if (!access) notFound();
    const operations = ownerOperations(process.env, boot.session, 'clients');
    const clients = await loadClients(access.organizationId, access.userId).catch(() => null);
    return (
        <OrganizationProvider initial={{ organization: boot.session.organization, memberships: boot.session.memberships }}>
            <OwnerAccess {...access}>
                <main className={'ops-preview ops-cobalt ' + geist.variable}>
                    <ClientDirectory clients={clients} operations={operations}
                        campaignsEnabled={process.env.SEO_OPS_CAMPAIGN_PILOT === 'true'} deliveryEnabled={process.env.SEO_OPS_DELIVERABLE_PILOT === 'true'} tasksEnabled={process.env.SEO_OPS_TASK_PILOT === 'true'} />
                </main>
            </OwnerAccess>
        </OrganizationProvider>
    );
}
