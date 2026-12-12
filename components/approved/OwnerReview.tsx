'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { panels, pilotHref, pilotView } from '@/lib/dashboard/pilot-view';
import { ArrowLeft, LockKeyhole, ChevronDown } from 'lucide-react';
import { useOrganization } from '@/components/providers/organization-provider';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { Analytics, Connections } from './Sources';
import { Graph } from './Graph';
import { stats, useSearch } from './useSearch';

type Client = { id: string; name: string };
type Props = {
    organizationId: string;
    userId: string;
    chartsEnabled: boolean;
    client: Client;
    clients: Client[];
    tasks: number | null;
    linked: number | null;
    deliverables: number | null;
    events: string;
};

export function OwnerReview(props: Props) {
    const { organization, memberships } = useOrganization();
    const { userId, isLoading } = useCurrentMember();
    if (isLoading)
        return (
            <p role="status" className="p-8">
                Checking access…
            </p>
        );
    if (
        organization?.id !== props.organizationId ||
        userId !== props.userId ||
        !memberships.some(
            (m) => m.userId === userId && m.organizationId === organization.id && m.role === 'owner',
        )
    )
        return (
            <p className="p-8">
                Account changed. <a href="/dashboard">Return to Classic</a>
            </p>
        );
    return <Review {...props} />;
}

function Review({ organizationId, chartsEnabled, client, clients, tasks, linked, deliverables, events }: Props) {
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
                        stats={stats(card.metrics, card.series, previous?.series)}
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
                            Classic shows deliverables one month at a time.
                        </p>
                        <div className="sourceSummary">
                            {(
                                [
                                    ['Top-level tasks', tasks],
                                    ['Top-level tasks linked to Basecamp', linked],
                                    ['Deliverables', deliverables],
                                ] as const
                            ).map(([label, value]) => (
                                <div key={label}>
                                    <span>{label}</span>
                                    <strong>{value?.toLocaleString('en-US') ?? '—'}</strong>
                                </div>
                            ))}
                        </div>
                        <p>
                            <a className="underline" href={'/tasks?client=' + encodeURIComponent(client.id)}>
                                View client tasks in Classic
                            </a>
                            {' · '}
                            <a className="underline" href={'/workspace/' + encodeURIComponent(client.id) + '?tab=deliverables'}>
                                View client deliverables in Classic
                            </a>
                        </p>
                        {[tasks, linked, deliverables].includes(null) && <p>Some counts are unavailable.</p>}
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
