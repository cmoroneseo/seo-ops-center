'use client';

import { useState } from 'react';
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
    const [days, range] = useState(28);
    const [metric, select] = useState(0);
    const [panel, show] = useState('Search Console');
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
                    <h1>
                        <span className="switchClient">
                            {client.name}
                            <ChevronDown />
                            <select
                                aria-label="Switch client"
                                value={client.id}
                                onChange={(e) =>
                                    window.location.assign(
                                        '/experience?client=' + encodeURIComponent(e.target.value),
                                    )
                                }
                            >
                                {clients.map((c) => (
                                    <option key={c.id} value={c.id}>
                                        {c.name}
                                    </option>
                                ))}
                            </select>
                        </span>
                    </h1>
                    <div className="push" />
                    <a className="action" href={'/workspace/' + encodeURIComponent(client.id)}>
                        Open client in Classic
                    </a>
                </div>
                <div className="sourceTabs">
                    <div className="uiChoice" role="group" aria-label="Client data">
                        {['Search Console', 'Analytics', 'Integrations'].map((name) => (
                            <button key={name} aria-pressed={panel === name} onClick={() => show(name)}>
                                {name}
                            </button>
                        ))}
                    </div>
                    {panel !== 'Integrations' && (
                        <select
                            className="action"
                            aria-label="Date range"
                            value={days}
                            onChange={(e) => range(Number(e.target.value))}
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
                        <div className="sourceSummary">
                            {(
                                [
                                    ['Top-level tasks', tasks],
                                    ['Linked to Basecamp', linked],
                                    ['Deliverables', deliverables],
                                ] as const
                            ).map(([label, value]) => (
                                <div key={label}>
                                    <span>{label}</span>
                                    <strong>{value?.toLocaleString('en-US') ?? '—'}</strong>
                                </div>
                            ))}
                        </div>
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
