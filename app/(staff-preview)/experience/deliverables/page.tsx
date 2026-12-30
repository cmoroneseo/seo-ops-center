import type { ClientSetupScope } from '@/lib/client-setup';
import { DeliverablesPlanView } from '@/components/approved/DeliverablesPlanView';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import { DB_TO_APP_STATUS } from '@/lib/workspace/client-status-filter';
import { PromisedDeliverables } from '@/components/approved/PromisedDeliverables';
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
import '@/app/(dashboard)/deliverables-plan.css';
import '../review.css';
import '../clients/directory.css';
import './delivery.css';
import Link from 'next/link';
import { deliveryMonth, deliveryReport, type PromiseRow, type DeliveryRow, type LinkedTask } from '@/lib/dashboard/delivery-pilot';
import { pacificToday } from '@/lib/deliverables-timeline/months';
import { isDeliverablesTimelineEnabledFor } from '@/lib/deliverables-timeline/flags';
import { formatPromisedTotal, fulfillmentCellLabel } from '@/lib/deliverables/fulfillment-cells';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Deliverables | SEO Ops', robots: { index: false, follow: false } };
const geist = Geist({ subsets: ['latin'], variable: '--font-ops', preload: false });

async function loadReport(org: string, id: string, month: string, today: string) {
    const db = await createUserSupabaseClient();
    const [promises, items, tasks] = await Promise.all([
        readPages<PromiseRow>((from, to) => db.from('deliverable_commitments')
            .select('id,title,type,cadence,starts_on,ends_on,is_active,total_quantity,quantity_per_month,custom_fields')
            .eq('organization_id', org).eq('client_id', id).order('id').range(from, to)),
        readPages<DeliveryRow>((from, to) => db.from('deliverables')
            .select('id,title,type,status,commitment_id,due_date')
            .eq('organization_id', org).eq('client_id', id).eq('month', month)
            .order('due_date').order('id').range(from, to)),
        readPages<LinkedTask>((from, to) => db.from('tasks').select('id,title,status,deliverable_id')
            .eq('organization_id', org).eq('client_id', id).not('deliverable_id', 'is', null)
            .order('title').order('id').range(from, to)),
    ]);
    return deliveryReport(id, month, today, promises, items, tasks);
}

type Query = { client?: string | string[]; month?: string | string[] };

export default async function Deliverables({ searchParams }: { searchParams: Promise<Query> }) {
    if (process.env.SEO_OPS_CLIENT_DIRECTORY !== 'true' || process.env.SEO_OPS_DELIVERABLE_PILOT !== 'true') notFound();
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const access = ownerPilot(process.env, boot.session);
    if (!access) notFound();
    const operations = ownerOperations(process.env, boot.session, 'deliverables');
    const query = await searchParams;
    const today = pacificToday();
    const month = deliveryMonth(query.month, today);
    if (!month) notFound();
    const db = await createUserSupabaseClient();
    const clients = await readPages<{ id: string; name: string; status: string; setup_scope: ClientSetupScope | null }>((from, to) => db.from('clients')
        .select('id,name,status,setup_scope').eq('organization_id', access.organizationId).order('name').order('id')
        .range(from, to)).catch(() => null);
    const client = selectedPilotClient(clients ?? [], query.client);
    if (clients && query.client !== undefined && !client) notFound();
    const isPlan = client?.setup_scope?.mode === 'deliverables';
    const report = client && !isPlan && await loadReport(access.organizationId, client.id, month, today).catch(() => null);
    const classic = '/workspace/' + client?.id + '?tab=deliverables';
    return (
        <OrganizationProvider initial={{ organization: boot.session.organization, memberships: boot.session.memberships }}>
            <OwnerAccess {...access}>
                <main className={'ops-preview ops-cobalt ' + geist.variable}>
                    <div className="approved ownerReview directory deliveryPilot"><section>
                        <div className="reviewHeader">
                            <Link href="/experience/clients" prefetch={false}><ArrowLeft size={16} aria-hidden /> Clients</Link>
                            <span>{operations ? 'Owner workspace' : 'Read-only pilot'}</span>
                        </div>
                        <h1>Deliverables</h1>
                        {clients && client && <>
                            <form className="rosterFilters" key={client.id + month}>
                                <select aria-label="Client" name="client" defaultValue={client.id}>
                                    {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                                {!isPlan && <label>Month<input type="month" name="month" required defaultValue={month} /></label>}
                                <button type="submit">View</button>
                            </form>
                            {ownerDesign(process.env, boot.session) && <ClientWorkLinks id={client.id} current="deliverables" />}
                            <div className="rosterCount flex-wrap">
                                {taskWorkspace(process.env, boot.session) &&
                                    <Link prefetch={false} href={'/experience/tasks?client=' + client.id}>Client tasks</Link>}
                                <Link href={classic} prefetch={false}>Classic deliverables <ArrowUpRight size={16} aria-hidden /></Link>
                                {isDeliverablesTimelineEnabledFor(client.id) &&
                                    <Link href={classic + '&deliverablesView=history'} prefetch={false}>History <ArrowUpRight size={16} aria-hidden /></Link>}
                            </div>
                        </>}
                        {isPlan ? (
                            deliverablesPlanEnabled() ? (
                                <DeliverablesPlanView readOnly={!operations} initialMonth={month}
                                    client={{
                                        id: client.id, clientName: client.name, organizationId: access.organizationId,
                                        status: DB_TO_APP_STATUS[client.status], setupScope: client.setup_scope ?? undefined,
                                    }} />
                            ) : <PromisedDeliverables name={client.name} scope={client.setup_scope} />
                        ) : !report ? <p role="status">{clients?.length === 0 ? 'No clients.' : 'Deliverables unavailable.'}</p> : <>
                            <h2>{client?.name} · {month}</h2>
                            {operations && client && <OwnerOperation key={client.id + month} access={operations}
                                area="deliverables" clientId={client.id} month={month} />}
                            <p>{formatPromisedTotal(report.cells)} promised · {report.items.length} generated · {report.items.filter(i => i.overdue).length} overdue</p>
                            {report.cells.length > 0 && <ul aria-label="Fulfillment">
                                {report.cells.map(cell => <li key={cell.type}>
                                    <div><strong>{cell.type}</strong>
                                        {report.commitments.filter(c => c.type === cell.type).map(c =>
                                            <small key={c.id}>{c.title} · {c.cadence.replace('_', ' ')} · {c.expected} scheduled</small>)}
                                        {!cell.promisedConfigured && <small>No commitment configured</small>}
                                    </div>
                                    <strong>{fulfillmentCellLabel(cell)} delivered</strong>
                                    <span>{cell.inProgress} in production · {cell.overdue} overdue</span>
                                </li>)}
                            </ul>}
                            <small>Promised includes work already issued against a commitment. History uses a separate ledger.</small>
                            <h2>Delivery records</h2>
                            {!report.items.length ? <p>No records for this month.</p> : <ul aria-label="Delivery records">
                                {report.items.map(item => <li key={item.id}>
                                    <div>{operations && client && <OwnerOperation access={operations} area="deliverables"
                                        clientId={client.id} month={month} itemId={item.id} />}
                                        <strong>{item.title}</strong><small>{item.type} · {report.commitments.find(c => c.id === item.commitmentId)?.title ?? 'No matching commitment'}</small></div>
                                    <div>{item.status}<small>{item.dueDate ? 'Due ' + item.dueDate : 'No due date'} {item.overdue && <strong>· Overdue</strong>}</small></div>
                                    <div>{item.tasks.length ? item.tasks.map(task =>
                                        <Link key={task.id} prefetch={false} href={'/tasks?task=' + task.id + '&filter=all&client=' + client?.id}>
                                            {task.title} · {task.status.replaceAll('_', ' ')} <ArrowUpRight size={16} aria-hidden />
                                        </Link>) : <small>No linked tasks</small>}</div>
                                </li>)}
                            </ul>}
                        </>}
                    </section></div>
                </main>
            </OwnerAccess>
        </OrganizationProvider>
    );
}
