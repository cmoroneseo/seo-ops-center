'use client';

import type { ClientSetupScope } from '@/lib/client-setup';
import { DeliverablesPlanTracker } from '@/components/deliverables/DeliverablesPlanTracker';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import type { ProjectStatus } from '@/lib/types';
import { PromisedDeliverables } from './PromisedDeliverables';
import { ClientWorkLinks } from './ClientWorkLinks';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { panels, pilotHref, pilotView } from '@/lib/dashboard/pilot-view';
import { ArrowLeft, LockKeyhole, ChevronDown } from 'lucide-react';
import { OwnerAccess } from './OwnerAccess';
import { Analytics, Connections } from './Sources';
import { Graph } from './Graph';
import { stats, useSearch } from './useSearch';

type Client = { id: string; name: string };
type Props = {
    organizationId: string;
    userId: string;
    workLinks?: boolean;
    chartsEnabled: boolean;
    directoryEnabled: boolean;
    client: Client & { status: ProjectStatus };
    setupScope?: ClientSetupScope;
    clients: Client[];
    tasks: number | null;
    linked: number | null;
    deliverables: number | null;
    events: string;
};

export function OwnerReview(props: Props) {
    return (
        <OwnerAccess organizationId={props.organizationId} userId={props.userId}>
            <Review {...props} />
        </OwnerAccess>
    );
}

function Review({ workLinks, organizationId, chartsEnabled, directoryEnabled, client, clients, setupScope, tasks, linked, deliverables, events }: Props) {
    const isPlan = setupScope?.mode === 'deliverables';
    const counts = [
        ['Top-level tasks', tasks],
        ['Top-level tasks linked to Basecamp', linked],
        ...(!isPlan ? [['Deliverables', deliverables] as const] : []),
    ] as const;
    const view = pilotView(useSearchParams());
    const { days, panel } = view;
    const [metric, select] = useState(0);
    function updateView(change: Partial<typeof view>) {
        window.history.pushState(null, '', pilotHref(client.id, { ...view, ...change }));
    }
    const { current, prior, failed, retry } = useSearch(organizationId, days, chartsEnabled);
    const card = current?.cards.find((c) => c.clientId === client.id);
    const previous = prior?.cards.find((c) => c.clientId === client.id);
    return (
        <div className="approved ownerReview">
            <section>
                <div className="reviewHeader">
                    <a href="/dashboard">
                        <ArrowLeft />
                        Back to Classic
                    </a>
                    {directoryEnabled && <a href="/experience/clients">Clients</a>}
                    <span>
                        <LockKeyhole />
                        Read-only pilot
                    </span>
                </div>
                <div className="title">
                    <div className="switchClient">
                        <h1>{client.name}</h1>
                        <ChevronDown aria-hidden="true" />
                        <select
                            aria-label="Switch client"
                            value={client.id}
                            onChange={(e) => window.location.assign(pilotHref(e.target.value, view))}
                        >
                            {clients.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="push" />
                    <a className="action" href={'/workspace/' + encodeURIComponent(client.id)}>
                        Open client in Classic
                    </a>
                </div>
                {workLinks && <ClientWorkLinks id={client.id} />}
                {isPlan && deliverablesPlanEnabled() ? (
                    <DeliverablesPlanTracker variant="approved" readOnly client={{
                        id: client.id, clientName: client.name, status: client.status, organizationId, setupScope,
                    }} />
                ) : <PromisedDeliverables scope={setupScope} />}
                <div className="sourceTabs">
                    <div className="uiChoice" role="group" aria-label="Client data">
                        {(Object.keys(panels) as (keyof typeof panels)[]).map((name) => (
                            <button key={name} aria-pressed={panel === name} onClick={() => updateView({ panel: name })}>
                                {name}
                            </button>
                        ))}
                    </div>
                    {panel !== 'Integrations' && (
                        <select
                            className="action"
                            aria-label="Date range"
                            value={days}
                            onChange={(e) => updateView({ days: e.target.value === '7' ? 7 : 28 })}
                        >
                            <option value={7}>Last 7 days</option>
                            <option value={28}>Last 28 days</option>
                        </select>
                    )}
                </div>
                {panel === 'Integrations' ? (
                    <Connections
                        readOnly
                        id={client.id}
                        org={organizationId}
                        tasks={null}
                        linkedCount={linked}
                        days={days}
                    />
                ) : !chartsEnabled ? (
                    <article className="empty">Performance charts require agency dashboard access.</article>
                ) : failed ? (
                    <article className="empty" role="alert">
                        Could not load performance. <button onClick={retry}>Retry</button>
                    </article>
                ) : !current ? (
                    <article className="empty" role="status">
                        Loading performance…
                    </article>
                ) : panel === 'Analytics' ? (
                    <Analytics
                        readOnly
                        id={client.id}
                        model={current}
                        prior={prior}
                        days={days}
                        loading={false}
                    />
                ) : card && current.buckets.length ? (
                    <Graph
                        key={days}
                        stats={stats(card, days, previous)}
                        dates={current.buckets}
                        metric={metric}
                        onMetric={select}
                        currentLabel={current.currentLabel}
                        previousLabel={current.previousLabel}
                    />
                ) : (
                    <article className="empty">No Search Console data for this period.</article>
                )}
                <div className="sourceView reviewEvidence">
                    <article>
                        <h2>Client work · All time</h2>
                        <p>
                            Counts include all dates and statuses for this client. Task counts exclude subtasks.
                            {!isPlan && 'Classic shows deliverables one month at a time.'}
                        </p>
                        <div className="sourceSummary">
                            {counts.map(([label, value]) => (
                                <div key={label}>
                                    <span>{label}</span>
                                    <strong>{value?.toLocaleString('en-US') ?? '—'}</strong>
                                </div>
                            ))}
                        </div>
                        <p className="workLinks">
                            <a className="underline" href={'/tasks?client=' + encodeURIComponent(client.id)}>
                                View client tasks in Classic
                            </a>
                            <a className="underline" href={'/workspace/' + encodeURIComponent(client.id) + '?tab=deliverables'}>
                                View client deliverables in Classic
                            </a>
                        </p>
                        {counts.some(([, value]) => value === null) && <p>Some counts are unavailable.</p>}
                    </article>
                    <article>
                        <h2>Saved event coverage</h2>
                        <p>{events}</p>
                    </article>
                </div>
            </section>
        </div>
    );
}
