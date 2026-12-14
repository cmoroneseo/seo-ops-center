import { ClientWorkLinks } from '@/components/approved/ClientWorkLinks';
import { ownerDesign } from '@/lib/dashboard/owner-design';
import { OwnerOperation } from '@/components/approved/OwnerOperation';
import { ownerOperations } from '@/lib/dashboard/task-workspace';
import { taskWorkspace } from '@/lib/dashboard/task-workspace';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { notFound } from 'next/navigation';
import { Geist } from 'next/font/google';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerPilot, selectedPilotClient } from '@/lib/dashboard/owner-pilot';
import { readPages } from '@/lib/deliverables-timeline/paged-read';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { OrganizationProvider } from '@/components/providers/organization-provider';
import { OwnerAccess } from '@/components/approved/OwnerAccess';
import '@/app/(dashboard)/experience.css';
import '@/app/(dashboard)/approved.css';
import '../review.css';
import '../clients/directory.css';
import Link from 'next/link';
import { pacificToday } from '@/lib/deliverables-timeline/months';

import { currentStrategy } from '@/lib/dashboard/campaign-strategy';
import { campaignRoadmap, campaignPilotEnabled, strategyPath } from '@/lib/dashboard/campaign-pilot';
import { CATEGORY_LABEL, PHASE_LABEL } from '@/lib/campaign-workspace/initiatives';
import { campaignWorkspaceEnabled } from '@/lib/campaign-workspace/flag';
import { CAMPAIGN_WORKSPACE_TAB } from '@/lib/campaign-workspace/view';
import './campaigns.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Campaigns | SEO Ops', robots: { index: false, follow: false } };
const geist = Geist({ subsets: ['latin'], variable: '--font-ops', preload: false });

async function loadCampaign(org: string, id: string) {
    const db = await createUserSupabaseClient();
    const [plan, roadmap] = await Promise.allSettled([
        currentStrategy(org, id),
        readPages<Record<string, unknown>>((from, to) => db.from('campaign_initiatives')
            .select('id,organization_id,client_id,title,purpose,owner_name,priority,state,starts_on,ends_on,phase,category,target_month,evidence_url,verified_on')
            .eq('organization_id', org).eq('client_id', id).order('id').range(from, to))
            .then(rows => campaignRoadmap(rows, org, id, pacificToday())),
    ]);
    return {
        plan: plan.status === 'fulfilled' ? plan.value : undefined,
        roadmap: roadmap.status === 'fulfilled' ? roadmap.value : undefined,
    };
}

type Query = { client?: string | string[] };

export default async function Campaigns({ searchParams }: { searchParams: Promise<Query> }) {
    if (!campaignPilotEnabled(process.env)) notFound();
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const access = ownerPilot(process.env, boot.session);
    if (!access) notFound();
    const operations = ownerOperations(process.env, boot.session, 'campaigns');
    const query = await searchParams;
    const db = await createUserSupabaseClient();
    const clients = await readPages<{ id: string; name: string }>((from, to) => db.from('clients')
        .select('id,name').eq('organization_id', access.organizationId).order('name').order('id')
        .range(from, to)).catch(() => null);
    const client = selectedPilotClient(clients ?? [], query.client);
    if (clients && query.client !== undefined && !client) notFound();
    const report = client && await loadCampaign(access.organizationId, client.id);
    const classic = '/workspace/' + client?.id + '?tab=';
    const plan = report?.plan;
    const roadmap = report?.roadmap;
    return (
        <OrganizationProvider initial={{ organization: boot.session.organization, memberships: boot.session.memberships }}>
            <OwnerAccess {...access}>
                <main className={'ops-preview ops-cobalt ' + geist.variable}>
                    <div className="approved ownerReview directory campaignPilot"><section>
                        <div className="reviewHeader">
                            <Link href="/experience/clients" prefetch={false}><ArrowLeft size={16} aria-hidden /> Clients</Link>
                            <span>{operations ? 'Owner workspace' : 'Read-only pilot'}</span>
                        </div>
                        <h1>Campaigns</h1>
                        {clients && client && <>
                            <form className="rosterFilters" key={client.id}>
                                <select aria-label="Client" name="client" defaultValue={client.id}>
                                    {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                                <button type="submit">View</button>
                            </form>
                            {ownerDesign(process.env, boot.session) && <ClientWorkLinks id={client.id} current="campaigns" />}
                            <div className="rosterCount flex-wrap">
                                {taskWorkspace(process.env, boot.session) &&
                                    <Link prefetch={false} href={'/experience/tasks?client=' + client.id}>Client tasks</Link>}
                                <Link href={classic + 'campaign'} prefetch={false}>Classic checklist <ArrowUpRight size={16} /></Link>
                                {campaignWorkspaceEnabled() && <Link href={classic + CAMPAIGN_WORKSPACE_TAB + '&campaignView=roadmap'} prefetch={false}>
                                    Classic roadmap <ArrowUpRight size={16} />
                                </Link>}
                            </div>
                            <h2>{client.name} · Strategy</h2>
                            {plan === undefined ? <p role="status">Plan unavailable.</p> : !plan ? <p>No current plan.</p> :
                                <article>
                                    <strong>{plan.title}</strong> · {plan.status.replaceAll('_', ' ')}
                                    {plan.summary && <p>{plan.summary}</p>}
                                    <small>Start · {plan.start_date || 'Not set'} &nbsp; Review · {plan.target_review_date || 'Not set'}</small>
                                    <Link href={strategyPath(client.id, plan.id)} prefetch={false}>
                                        View strategy in Classic <ArrowUpRight size={16} aria-hidden />
                                    </Link>
                                </article>}
                            <h2>Roadmap</h2>
                            {operations && <OwnerOperation key={client.id} access={operations}
                                area="campaigns" clientId={client.id} today={pacificToday()} />}
                            {!roadmap ? <p role="status">Roadmap unavailable.</p> : !roadmap.rows.length ? <p>No initiatives.</p> : <>
                                <p>{roadmap.rows.length} initiatives · {roadmap.blocked} blocked</p>
                                <p>{roadmap.next ? 'Next milestone · ' + roadmap.next.title + ' · ' + roadmap.next.dateLabel : 'No upcoming milestone.'}</p>
                                <ul aria-label="Campaign initiatives">
                                    {roadmap.rows.map(row => <li key={row.id}>
                                        <div><strong>{row.title}</strong>
                                            <small>{row.phase ? PHASE_LABEL[row.phase] : 'No phase'} · {row.category ? CATEGORY_LABEL[row.category] : 'No category'}</small>
                                            {row.purpose && <p>{row.purpose}</p>}
                                        </div>
                                        <div>{row.priorityLabel} · {row.owner}<small>{row.datesLabel}</small></div>
                                        <div><strong>{row.stateLabel}</strong>
                                            {operations && <OwnerOperation access={operations} area="campaigns"
                                                clientId={client.id} today={pacificToday()} initiativeId={row.id} />}
                                        </div>
                                    </li>)}
                                </ul>
                            </>}
                        </>}
                        {!client && <p role="status">{clients ? 'No clients.' : 'Clients unavailable.'}</p>}
                    </section></div>
                </main>
            </OwnerAccess>
        </OrganizationProvider>
    );
}
