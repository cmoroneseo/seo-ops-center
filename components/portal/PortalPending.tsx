'use client';

import { useState, useEffect } from 'react';
import { FileText, ChevronRight } from 'lucide-react';
import { PortalLink as Link, usePortalView } from './PortalViewContext';
import { portalDate, portalToday } from '@/lib/portal/dashboard';
import { FeedbackThread } from './FeedbackThread';
import type { PortalFeedbackEntry, PortalPendingItem } from '@/lib/portal/progress';

export function PortalPending({
    items,
    feedback,
    planId,
}: {
    items: PortalPendingItem[];
    feedback: PortalFeedbackEntry[];
    planId?: string;
}) {
    const { readOnly, pilot } = usePortalView();
    const keyFor = (item: PortalPendingItem) =>
        (item.kind === 'waiting_item' ? 'waiting' : item.kind) + '-' + item.id;
    const [selected, select] = useState('');
    useEffect(() => {
        if (!pilot) return;
        const sync = () => {
            const hash = window.location.hash.slice(1);
            select(hash);
            if (hash && window.matchMedia('(max-width: 800px)').matches)
                requestAnimationFrame(() =>
                    document.getElementById(hash)?.scrollIntoView({ block: 'nearest' }),
                );
        };
        sync();
        window.addEventListener('hashchange', sync);
        return () => window.removeEventListener('hashchange', sync);
    }, [pilot]);
    const active = items.find((i) => keyFor(i) === selected) ?? items[0];
    if (items.length === 0) {
        return (
            <div className="rounded-xl border border-border bg-card p-6">
                <h2 className="text-xl font-semibold">Nothing is waiting on you</h2>
                <p className="mt-2 text-sm text-muted-foreground">
                    When the team needs a decision, or a piece of content is ready to review, it will show up
                    here.
                </p>
            </div>
        );
    }

    return (
        <div className={pilot ? 'reviewLayout' : undefined}>
            {pilot && (
                <div className="clientDesign">
                    <div className="portal">
                        <div className="pBody">
                            <article className="pQueue">
                                <h2>
                                    Needs your review <span className="counter">{items.length}</span>
                                </h2>
                                {items.map((i) => (
                                    <a
                                        className="queueLink"
                                        key={keyFor(i)}
                                        href={'#' + keyFor(i)}
                                        aria-current={i === active ? 'true' : undefined}
                                    >
                                        <span className="pIcon">
                                            <FileText />
                                        </span>
                                        <div className="grow">
                                            <strong>{i.title}</strong>
                                            <small>{i.kind.replaceAll('_', ' ')}</small>
                                        </div>
                                        <ChevronRight />
                                    </a>
                                ))}
                            </article>
                        </div>
                    </div>
                </div>
            )}
            <ul className={pilot ? 'pilotPending' : 'space-y-4'}>
                {items.map((item) => {
                    const thread =
                        item.kind === 'plan' && planId
                            ? feedback.filter(
                                  (entry) => entry.subjectType === 'plan' && entry.subjectId === planId,
                              )
                            : item.kind === 'waiting_item'
                              ? feedback.filter(
                                    (entry) =>
                                        entry.subjectType === 'waiting_item' && entry.subjectId === item.id,
                                )
                              : [];
                    return (
                        <li
                            hidden={pilot && item !== active}
                            id={
                                item.kind === 'waiting_item'
                                    ? `waiting-${item.id}`
                                    : pilot
                                      ? `${item.kind}-${item.id}`
                                      : undefined
                            }
                            key={`${item.kind}-${item.id}`}
                            className="rounded-xl border border-border bg-card p-5"
                        >
                            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                                {item.kind === 'plan'
                                    ? 'SEO Plan'
                                    : item.kind === 'content_review'
                                      ? 'Content review'
                                      : 'Waiting on you'}
                            </p>
                            <h2 className="mt-1 text-lg font-semibold">{item.title}</h2>
                            {item.dueDate && (
                                <p className="mt-2 text-sm font-medium">
                                    {item.dueDate < portalToday()
                                        ? 'Past requested date: '
                                        : 'Please respond by '}
                                    {portalDate(item.dueDate)}
                                </p>
                            )}
                            {item.impact && (
                                <p className="mt-2 text-sm text-muted-foreground">
                                    This unlocks: {item.impact}
                                </p>
                            )}
                            {item.detail && (
                                <p className="mt-2 text-sm text-muted-foreground">{item.detail}</p>
                            )}
                            <div className="mt-3">
                                {item.external ? (
                                    readOnly ? (
                                        <p className="text-sm text-muted-foreground">
                                            Content review is disabled in client preview.
                                        </p>
                                    ) : (
                                        <a
                                            href={item.href}
                                            className="text-sm font-medium text-primary hover:underline"
                                        >
                                            Open content review
                                        </a>
                                    )
                                ) : item.kind === 'plan' ? (
                                    <Link
                                        href={item.href}
                                        className="text-sm font-medium text-primary hover:underline"
                                    >
                                        Review the SEO Plan
                                    </Link>
                                ) : null}
                            </div>
                            {item.kind === 'plan' && planId && (
                                <FeedbackThread subjectType="plan" subjectId={planId} entries={thread} />
                            )}
                            {item.kind === 'waiting_item' && (
                                <FeedbackThread
                                    subjectType="waiting_item"
                                    subjectId={item.id}
                                    entries={thread}
                                />
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
