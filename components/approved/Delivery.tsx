'use client';
import { useState } from 'react';
import { CalendarDays, ChevronRight, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ClientProject, Deliverable } from '@/lib/types';
import { DeliverablesPlanTracker } from '@/components/deliverables/DeliverablesPlanTracker';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import { PromisedDeliverables } from './PromisedDeliverables';
import { Mark } from './Mark';
import { Button } from './Tasks';

export function Delivery({
    clients,
    items,
    month,
    manage,
    open,
}: {
    clients: ClientProject[];
    items?: Deliverable[];
    month: string;
    manage: () => void;
    open: (item: Deliverable) => void;
}) {
    const [selected, set] = useState('');
    const router = useRouter();
    const active = clients.filter((c) => !selected || c.id === selected);
    const plans = active.filter(c => c.setupScope?.mode === 'deliverables');
    const monthly = active.filter(c => c.setupScope?.mode !== 'deliverables');
    const delivered = (d: Deliverable) => ['Approved', 'Published'].includes(d.status);
    return (
        <div className="approved">
            <section>
                <div className="title">
                    <h1>Deliverables</h1>
                    <div className="push" />
                    <Button
                        icon={Plus}
                        onClick={() =>
                            router.push(selected ? '/tasks?create=1&client=' + selected : '/tasks?create=1')
                        }
                    >
                        New task
                    </Button>
                </div>
                <div className="tabs">
                    <button className={!selected ? 'chosen' : ''} onClick={() => set('')}>
                        All clients
                    </button>
                    {clients.map((c) => (
                        <button
                            className={selected === c.id ? 'chosen' : ''}
                            key={c.id}
                            onClick={() => set(c.id)}
                        >
                            {c.clientName}
                        </button>
                    ))}
                </div>
                <div className="stack">
                    {plans.map(c => deliverablesPlanEnabled()
                        ? <DeliverablesPlanTracker key={c.id} client={c} variant="approved" />
                        : <PromisedDeliverables key={c.id} name={c.clientName} scope={c.setupScope} />)}
                    {(monthly.length > 0 || !plans.length) && <article>
                        <h2>
                            {month} deliverables
                            <button className="uiButton ghost push" onClick={manage}>
                                Fulfillment matrix <ChevronRight />
                            </button>
                        </h2>
                        <div className="list">
                            {monthly.map((c) => {
                                const work = items?.filter((d) => d.clientId === c.id) ?? [];
                                if (!work.length) return null;
                                const count = work.filter(delivered).length;
                                const next =
                                    work
                                        .filter((d) => !delivered(d))
                                        .sort((a, b) =>
                                            (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
                                        )[0] ?? work[0];
                                return (
                                    <button key={c.id} className="row wide" onClick={() => open(next)}>
                                        <Mark client={c} name={c.clientName} />
                                        <div className="grow">
                                            {next.title}
                                            <small>
                                                {c.clientName}
                                                {next.dueDate
                                                    ? ' · ' +
                                                      new Date(next.dueDate + 'T12:00').toLocaleDateString(
                                                          'en-US',
                                                          { month: 'short', day: 'numeric' },
                                                      )
                                                    : ''}
                                            </small>
                                        </div>
                                        <span className="bar">
                                            <b style={{ width: (100 * count) / work.length + '%' }} />
                                        </span>
                                        <span className="muted">
                                            {count}/{work.length} delivered
                                        </span>
                                        <ChevronRight />
                                    </button>
                                );
                            })}
                            {!items?.some((d) => monthly.some((c) => c.id === d.clientId)) && (
                                <p className="empty">
                                    {items
                                        ? 'No scheduled deliverables for this month.'
                                        : 'Loading deliverables…'}
                                </p>
                            )}
                        </div>
                    </article>}
                    {monthly.map((c) => {
                        const content =
                            items?.filter((d) => d.clientId === c.id && d.type === 'Content') ?? [];
                        if (!content.length) return null;
                        return (
                            <article className="summaryBar" key={c.id}>
                                <CalendarDays />
                                <div className="grow">
                                    <b>
                                        {c.clientName} · {month} content plan
                                    </b>
                                    <small>
                                        {content.length} items ·{' '}
                                        {content.filter((d) => d.status === 'Review').length} in review ·{' '}
                                        {content.filter((d) => d.status === 'Published').length} published
                                    </small>
                                </div>
                                <button
                                    className="action connect"
                                    onClick={() =>
                                        router.push('/workspace/' + c.id + '?tab=overview&studio=planner')
                                    }
                                >
                                    Open planner
                                    <ChevronRight />
                                </button>
                            </article>
                        );
                    })}
                </div>
            </section>
        </div>
    );
}
