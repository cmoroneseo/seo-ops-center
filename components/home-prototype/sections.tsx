'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
    ArrowRight,
    CalendarClock,
    ChevronRight,
    CircleAlert,
    CircleCheck,
    Clock,
    FileSearch,
    Info,
    Play,
    PlugZap,
    Scale,
    Target,
    TrendingDown,
    UserPlus,
    Users,
} from 'lucide-react';
import type { Task } from '@/lib/types';
import type { ClientSearch, DeclineGroup, QueueItem } from '@/lib/home-prototype/types';
import {
    agencyTotals,
    dueBucket,
    dueLabel,
    formatCompact,
    formatCtr,
    formatInt,
    formatPct,
    formatPosition,
    hasMeasurement,
    isAssignedTo,
    movers,
    pctChange,
    positionDelta,
    shortSignal,
    teamExceptions,
} from '@/lib/home-prototype/logic';
import { useHome } from './context';
import { Badge, Checkbox, Delta, I, NavLink, Sparkline } from './ui';

const PERIOD_WORDS = { '7d': 'last 7 days', '28d': 'last 28 days' } as const;

function personName(id: string | undefined, people: { id: string; name: string }[]) {
    if (!id) return 'Unassigned';
    return people.find(person => person.id === id)?.name.split(' ')[0] ?? 'Someone';
}

function DueBadge({ task }: { task: Task }) {
    const { state } = useHome();
    const bucket = dueBucket(task, state.today);
    const text = dueLabel(task, state.today);
    if (bucket === 'overdue') return <Badge tone="danger" icon={CircleAlert}>{text}</Badge>;
    if (bucket === 'today') return <Badge tone="info" icon={Clock}>{text}</Badge>;
    if (bucket === 'done') return <Badge tone="success" icon={CircleCheck}>Done</Badge>;
    return <span className="hp-muted" style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{text}</span>;
}

function useElapsed(since: number | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (since == null) return;
        const id = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(id);
    }, [since]);
    if (since == null) return '';
    const seconds = Math.max(0, Math.floor((now - since) / 1000));
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
    const ss = String(seconds % 60).padStart(2, '0');
    return `${mm}:${ss}`;
}

// =====================================================================
// Start here — the single most important thing, with the one primary action
// =====================================================================

export function FocusCard({ item }: { item: QueueItem | null }) {
    const { state } = useHome();
    if (!item) return <ClearFocus />;
    return (
        <section className="hp-card hp-focus hp-swap" aria-labelledby="hp-focus-title" key={item.id}>
            {item.kind === 'decline' ? <DeclineFocus decline={item.decline} /> : <TaskFocus task={item.task} reason={state.role === 'member' ? 'Your next task' : 'Your most urgent task'} />}
        </section>
    );
}

function DeclineFocus({ decline }: { decline: DeclineGroup }) {
    const { state, actions } = useHome();
    const client = state.model.clients.find(entry => entry.clientId === decline.clientId);
    return (
        <>
            <p className="hp-focus-eyebrow">
                <I icon={Target} size={12} />
                Start here · Biggest search decline nobody owns
                {decline.preliminary ? <Badge tone="warning" icon={Info}>Preliminary data</Badge> : null}
            </p>
            <h2 id="hp-focus-title" className="hp-focus-title">
                {decline.name} is losing search visibility
            </h2>
            <p className="hp-focus-meta">
                <span>
                    <I icon={CalendarClock} size={16} />
                    {state.model.currentLabel} vs {state.model.previousLabel}
                </span>
                {client?.queries[0] ? <span>Top query: “{client.queries[0].query}”</span> : null}
            </p>
            <div className="hp-evidence">
                {decline.signals.map(signal => (
                    <div className="hp-stat" key={signal.kind}>
                        <div className="hp-stat-label">{signal.kind === 'position' ? 'Avg. position (lower is better)' : signal.kind === 'clicks' ? 'Clicks' : 'Impressions'}</div>
                        <div className="hp-stat-value">
                            {signal.kind === 'position' ? formatPosition(signal.current) : formatInt(signal.current)}
                            <Delta change={signal.change} invert={signal.kind === 'position'} format={signal.kind === 'position' ? value => `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}` : undefined} />
                        </div>
                        <div className="hp-stat-from">was {signal.kind === 'position' ? formatPosition(signal.previous) : formatInt(signal.previous)}</div>
                    </div>
                ))}
            </div>
            <div className="hp-focus-actions">
                <button type="button" className="hp-btn hp-btn-primary" onClick={() => actions.investigate(decline.clientId)}>
                    <I icon={FileSearch} />
                    Start investigation
                </button>
                <button type="button" className="hp-btn hp-btn-secondary" onClick={() => actions.openClient(decline.clientId)}>
                    Inspect search data
                </button>
                <span className="hp-focus-note">
                    <I icon={Info} size={12} />
                    No open task covers this yet
                </span>
            </div>
        </>
    );
}

function TaskFocus({ task, reason }: { task: Task; reason: string }) {
    const { state, actions } = useHome();
    const working = state.working?.taskId === task.id;
    const elapsed = useElapsed(working ? state.working!.since : null);
    const bucket = dueBucket(task, state.today);
    return (
        <>
            <p className="hp-focus-eyebrow">
                <I icon={Target} size={12} />
                Start here · {reason}
            </p>
            <h2 id="hp-focus-title" className="hp-focus-title">
                {task.title}
            </h2>
            <p className="hp-focus-meta">
                <span>{task.clientName}</span>
                <DueBadge task={task} />
                {task.estimatedHours ? (
                    <span>
                        <I icon={Clock} size={12} />
                        About {task.estimatedHours} h
                    </span>
                ) : null}
                {task.priority === 'urgent' || task.priority === 'high' ? <Badge tone="neutral">{task.priority === 'urgent' ? 'Urgent' : 'High priority'}</Badge> : null}
            </p>
            {task.description ? <p style={{ marginTop: 16, maxWidth: '64ch' }}>{task.description}</p> : null}
            <div className="hp-focus-actions">
                {working ? (
                    <>
                        <span className="hp-working" role="timer" aria-live="off">
                            <span className="hp-dot-pulse" aria-hidden="true" />
                            Working · {elapsed}
                        </span>
                        <button type="button" className="hp-btn hp-btn-primary" onClick={() => actions.toggleTask(task.id)}>
                            <I icon={CircleCheck} />
                            Mark done
                        </button>
                    </>
                ) : (
                    <button type="button" className="hp-btn hp-btn-primary" onClick={() => actions.startTask(task.id)}>
                        <I icon={Play} />
                        {bucket === 'upcoming' || bucket === 'undated' ? 'Start early' : 'Start task'}
                    </button>
                )}
                <button type="button" className="hp-btn hp-btn-secondary" onClick={() => actions.openTask(task.id)}>
                    Open task
                </button>
                {!working ? (
                    <button type="button" className="hp-btn hp-btn-ghost" onClick={() => actions.toggleTask(task.id)}>
                        Already done
                    </button>
                ) : null}
            </div>
        </>
    );
}

function ClearFocus() {
    const { state, actions } = useHome();
    const next = state.tasks
        .filter(task => task.status !== 'done' && isAssignedTo(task, state.user.id))
        .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))[0];
    return (
        <section className="hp-card hp-swap" aria-labelledby="hp-focus-title">
            <div className="hp-empty">
                <span className="hp-empty-icon">
                    <I icon={CircleCheck} size={20} />
                </span>
                <h2 id="hp-focus-title" className="hp-empty-title">
                    Nothing needs you right now
                </h2>
                <p className="hp-muted">
                    {state.role === 'member'
                        ? 'Nothing overdue and nothing due today.'
                        : `No search declines in the ${PERIOD_WORDS[state.period]}, and nothing of yours is overdue or due today.`}
                </p>
                {next ? (
                    <div className="hp-focus-actions" style={{ marginTop: 8 }}>
                        <button type="button" className="hp-btn hp-btn-secondary" onClick={() => actions.openTask(next.id)}>
                            Get ahead: {next.title}
                            <I icon={ArrowRight} />
                        </button>
                        <span className="hp-focus-note">
                            {next.clientName} · {dueLabel(next, state.today)}
                        </span>
                    </div>
                ) : null}
            </div>
        </section>
    );
}

// =====================================================================
// Queue rows
// =====================================================================

function TaskRow({ task, showAssignee = false }: { task: Task; showAssignee?: boolean }) {
    const { state, actions } = useHome();
    const done = task.status === 'done';
    const working = state.working?.taskId === task.id;
    return (
        <div className={`hp-row${done ? ' is-done' : ''}`}>
            <div className="hp-row-lead">
                <Checkbox checked={done} label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`} onChange={() => actions.toggleTask(task.id)} />
            </div>
            <div className="hp-row-main">
                <button type="button" className="hp-row-title" onClick={() => actions.openTask(task.id)}>
                    {task.title}
                </button>
                <div className="hp-row-meta">
                    <span>{task.clientName}</span>
                    {showAssignee ? <span>· {personName(task.assigneeIds?.[0], state.people)}</span> : null}
                    {working ? <Badge tone="info">Working now</Badge> : task.status === 'in_progress' ? <span>· In progress</span> : null}
                </div>
            </div>
            <div className="hp-row-trail">
                <DueBadge task={task} />
            </div>
        </div>
    );
}

function DeclineRow({ decline }: { decline: DeclineGroup }) {
    const { state, actions } = useHome();
    const linked = decline.linkedTask;
    return (
        <div className="hp-row">
            <div className="hp-row-lead">
                <span className="hp-sign hp-sign-danger">
                    <I icon={TrendingDown} />
                </span>
            </div>
            <div className="hp-row-main">
                <button type="button" className="hp-row-title" onClick={() => actions.openClient(decline.clientId)}>
                    {decline.name} — search slipping
                </button>
                <div className="hp-chips">
                    {decline.signals.map(signal => (
                        <Badge key={signal.kind} tone="danger">
                            {shortSignal(signal)}
                        </Badge>
                    ))}
                    {decline.preliminary ? <Badge tone="warning" icon={Info}>Preliminary</Badge> : null}
                </div>
                <div className="hp-row-meta">
                    <span>{PERIOD_WORDS[state.period]} vs previous</span>
                    {linked ? (
                        <span>
                            · {personName(linked.assigneeIds?.[0], state.people)} is investigating ({linked.status === 'in_progress' ? 'in progress' : 'to do'})
                        </span>
                    ) : null}
                </div>
            </div>
            <div className="hp-row-trail">
                {linked ? (
                    <button type="button" className="hp-btn hp-btn-ghost hp-btn-sm" onClick={() => actions.openTask(linked.id)}>
                        Open task
                    </button>
                ) : (
                    <button type="button" className="hp-btn hp-btn-ghost hp-btn-sm" onClick={() => actions.investigate(decline.clientId)}>
                        Create task
                    </button>
                )}
            </div>
        </div>
    );
}

function MissingDataRow({ missing }: { missing: ClientSearch[] }) {
    const { actions } = useHome();
    if (missing.length === 0) return null;
    return (
        <div className="hp-row">
            <div className="hp-row-lead">
                <span className="hp-sign hp-sign-warning">
                    <I icon={PlugZap} />
                </span>
            </div>
            <div className="hp-row-main">
                <span className="hp-row-title" style={{ cursor: 'default', textDecoration: 'none' }}>
                    {missing.length === 1 ? '1 client has no search data' : `${missing.length} clients have no search data`}
                </span>
                <div className="hp-row-meta" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                    {missing.map(client => (
                        <span key={client.clientId}>
                            <strong style={{ fontWeight: 550 }}>{client.name}</strong> — {client.statusNote}
                        </span>
                    ))}
                </div>
            </div>
            <div className="hp-row-trail">
                <NavLink href="/workspace?filter=search-missing" onNavigate={actions.navigate} className="hp-btn hp-btn-ghost hp-btn-sm">
                    Check connections
                </NavLink>
            </div>
        </div>
    );
}

function IncomparableRow({ clients }: { clients: ClientSearch[] }) {
    const { actions } = useHome();
    if (clients.length === 0) return null;
    return (
        <div className="hp-row">
            <div className="hp-row-lead">
                <span className="hp-sign hp-sign-neutral">
                    <I icon={Scale} />
                </span>
            </div>
            <div className="hp-row-main">
                <span className="hp-row-title" style={{ cursor: 'default', textDecoration: 'none' }}>
                    {clients.length === 1 ? '1 client can’t be compared yet' : `${clients.length} clients can’t be compared yet`}
                </span>
                <div className="hp-row-meta" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                    {clients.map(client => (
                        <span key={client.clientId}>
                            <button type="button" className="hp-link" onClick={() => actions.openClient(client.clientId)}>
                                {client.name}
                            </button>{' '}
                            — {client.comparabilityNote}
                        </span>
                    ))}
                </div>
            </div>
            <div />
        </div>
    );
}

function QueueRow({ item }: { item: QueueItem }) {
    return item.kind === 'decline' ? <DeclineRow decline={item.decline} /> : <TaskRow task={item.task} />;
}

function DoneToday() {
    const { state } = useHome();
    const [open, setOpen] = useState(false);
    const done = state.doneToday.map(id => state.tasks.find(task => task.id === id)).filter((task): task is Task => !!task && task.status === 'done');
    if (done.length === 0) return null;
    return (
        <>
            <button type="button" className="hp-disclosure" aria-expanded={open} onClick={() => setOpen(value => !value)}>
                <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="hp-chevron" />
                Done today ({done.length})
            </button>
            {open ? (
                <ul className="hp-list">
                    {done.map(task => (
                        <li key={task.id}>
                            <TaskRow task={task} />
                        </li>
                    ))}
                </ul>
            ) : null}
        </>
    );
}

/** Manager & owner: everything after the focus item, one flat ranked list. */
export function QueueCard({ title, items, missing = [], incomparable = [], laterTasks = [] }: { title: string; items: QueueItem[]; missing?: ClientSearch[]; incomparable?: ClientSearch[]; laterTasks?: Task[] }) {
    const { state, actions } = useHome();
    const [laterOpen, setLaterOpen] = useState(false);
    const count = items.length + (missing.length ? 1 : 0) + (incomparable.length ? 1 : 0);
    const hasDone = state.doneToday.length > 0;
    if (count === 0 && laterTasks.length === 0 && !hasDone) return null;
    return (
        <section className="hp-card" aria-labelledby="hp-queue-title">
            <div className="hp-card-head">
                <h2 id="hp-queue-title" className="hp-card-title">
                    {title}
                    {count ? <span className="hp-count">{count}</span> : null}
                </h2>
                <NavLink href="/tasks?filter=mine" onNavigate={actions.navigate}>
                    All my tasks
                    <I icon={ChevronRight} size={12} />
                </NavLink>
            </div>
            {count === 0 ? (
                <p className="hp-card-body hp-muted">Nothing else needs you today.</p>
            ) : (
                <ul className="hp-list" style={{ borderTop: '1px solid #DFE4ED' }}>
                    {items.map(item => (
                        <li key={item.id}>
                            <QueueRow item={item} />
                        </li>
                    ))}
                    {missing.length ? (
                        <li>
                            <MissingDataRow missing={missing} />
                        </li>
                    ) : null}
                    {incomparable.length ? (
                        <li>
                            <IncomparableRow clients={incomparable} />
                        </li>
                    ) : null}
                </ul>
            )}
            {laterTasks.length ? (
                <>
                    <button type="button" className="hp-disclosure" aria-expanded={laterOpen} onClick={() => setLaterOpen(value => !value)}>
                        <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="hp-chevron" />
                        Later — not due today ({laterTasks.length})
                    </button>
                    {laterOpen ? (
                        <ul className="hp-list">
                            {laterTasks.map(task => (
                                <li key={task.id}>
                                    <TaskRow task={task} />
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </>
            ) : null}
            <DoneToday />
        </section>
    );
}

/** Team member: their whole list, grouped by when it is due. */
export function MyTasksCard({ items }: { items: QueueItem[] }) {
    const { actions } = useHome();
    const groups: Array<{ key: string; label: string; tasks: Task[] }> = [
        { key: 'overdue', label: 'Overdue', tasks: [] },
        { key: 'today', label: 'Due today', tasks: [] },
        { key: 'upcoming', label: 'Coming up', tasks: [] },
        { key: 'undated', label: 'No due date', tasks: [] },
    ];
    for (const item of items) {
        if (item.kind !== 'task') continue;
        groups.find(group => group.key === item.bucket)?.tasks.push(item.task);
    }
    groups[2].tasks.sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
    const total = items.length;
    return (
        <section className="hp-card" aria-labelledby="hp-mine-title">
            <div className="hp-card-head">
                <h2 id="hp-mine-title" className="hp-card-title">
                    Then
                    {total ? <span className="hp-count">{total}</span> : null}
                </h2>
                <NavLink href="/tasks?filter=mine" onNavigate={actions.navigate}>
                    All my tasks
                    <I icon={ChevronRight} size={12} />
                </NavLink>
            </div>
            {total === 0 ? <p className="hp-card-body hp-muted">Nothing else is assigned to you.</p> : null}
            {groups
                .filter(group => group.tasks.length)
                .map(group => (
                    <div key={group.key}>
                        <h3 className="hp-section-label">
                            <span>{group.label}</span>
                            <span>{group.tasks.length}</span>
                        </h3>
                        <ul className="hp-list">
                            {group.tasks.map(task => (
                                <li key={task.id}>
                                    <TaskRow task={task} />
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
            <DoneToday />
        </section>
    );
}

// =====================================================================
// Agency search — compact pulse (manager, member) or the owner's focus
// =====================================================================

function previousShape(spark: number[], ratio: number) {
    // Sample-only comparison line: the fixture has previous totals but no previous daily series.
    return spark.map((value, index) => Math.round(value * ratio * (1 + Math.sin(index / 2.4) * 0.05)));
}

function PreliminaryNotice() {
    const { state } = useHome();
    if (!state.model.preliminary) return null;
    return (
        <p className="hp-notice hp-notice-warning">
            <I icon={Info} />
            <span>
                <strong style={{ fontWeight: 600 }}>Preliminary.</strong> {state.model.preliminaryNote}
            </span>
        </p>
    );
}

function CoverageLine({ paired, reporting, total }: { paired: number; reporting: number; total: number }) {
    const missing = total - reporting;
    return (
        <p className="hp-muted" style={{ fontSize: 12, lineHeight: '16px' }}>
            Compares {paired} of {total} clients that have both periods.
            {reporting - paired > 0 ? ` ${reporting - paired} can’t be compared yet.` : ''}
            {missing > 0 ? ` ${missing} ${missing === 1 ? 'has' : 'have'} no data — not counted as zero.` : ''}
        </p>
    );
}

export function PulseCard() {
    const { state, actions } = useHome();
    const totals = useMemo(() => agencyTotals(state.model), [state.model]);
    const ratio = totals.clicks.current ? (totals.clicks.previous ?? 0) / totals.clicks.current : 1;
    const none = totals.paired === 0;
    return (
        <section className="hp-card" aria-labelledby="hp-pulse-title">
            <div className="hp-card-head">
                <h2 id="hp-pulse-title" className="hp-card-title">
                    Agency search
                </h2>
                <span className="hp-muted" style={{ fontSize: 12 }}>
                    {state.model.currentLabel}
                </span>
            </div>
            <div className="hp-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <PreliminaryNotice />
                {none ? (
                    <p className="hp-muted">No client has two comparable periods yet, so there is no change to show.</p>
                ) : (
                    <>
                        <div>
                            <div className="hp-stat-label">Clicks</div>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                                <span className="hp-metric-value">{formatInt(totals.clicks.current)}</span>
                                <Delta change={pctChange(totals.clicks)} />
                                <span className="hp-muted" style={{ fontSize: 12 }}>
                                    vs {formatInt(totals.clicks.previous)}
                                </span>
                            </div>
                        </div>
                        <Sparkline values={totals.spark} previous={previousShape(totals.spark, ratio)} width={320} height={48} label={`Daily clicks, ${state.model.currentLabel}, with previous period dashed`} />
                        <div className="hp-legend">
                            <span><i /> {state.model.currentLabel}</span>
                            <span><i className="is-prev" /> Previous period</span>
                        </div>
                        <div className="hp-metrics" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                            <SmallMetric label="Impressions" value={formatCompact(totals.impressions.current)} delta={<Delta change={pctChange(totals.impressions)} />} />
                            <SmallMetric label="Avg. position" value={formatPosition(totals.position.current)} delta={<PositionDelta value={positionDelta(totals.position)} />} />
                            <SmallMetric label="CTR" value={formatCtr(totals.ctr.current)} delta={<CtrDelta current={totals.ctr.current} previous={totals.ctr.previous} />} />
                        </div>
                    </>
                )}
                <CoverageLine paired={totals.paired} reporting={totals.reporting} total={totals.total} />
            </div>
            <div className="hp-card-foot">
                <NavLink href="/agency" onNavigate={actions.navigate}>
                    Search performance
                    <I icon={ChevronRight} size={12} />
                </NavLink>
            </div>
        </section>
    );
}

function SmallMetric({ label, value, delta }: { label: string; value: string; delta: ReactNode }) {
    return (
        <div>
            <div className="hp-stat-label">{label}</div>
            <div className="hp-metric-value is-small">{value}</div>
            <div className="hp-metric-sub">{delta}</div>
        </div>
    );
}

function PositionDelta({ value }: { value: number | null }) {
    return <Delta change={value} invert format={v => `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`} />;
}

function CtrDelta({ current, previous }: { current: number | null; previous: number | null }) {
    const diff = current != null && previous != null ? current - previous : null;
    return <Delta change={diff} format={v => `${v > 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)} pts`} />;
}

/** Owner: cross-client trend, biggest movers, and data gaps — all in the top section. */
export function PortfolioFocus() {
    const { state, actions } = useHome();
    const totals = useMemo(() => agencyTotals(state.model), [state.model]);
    const moved = useMemo(() => movers(state.model), [state.model]);
    const ratio = totals.clicks.current ? (totals.clicks.previous ?? 0) / totals.clicks.current : 1;
    const biggestDecline = moved.decliners[0];
    const maxMove = Math.max(0.01, ...[...moved.gainers, ...moved.decliners].map(entry => Math.abs(entry.change)));
    return (
        <section className="hp-card hp-focus hp-swap" aria-labelledby="hp-portfolio-title">
            <p className="hp-focus-eyebrow">
                <I icon={Target} size={12} />
                Portfolio · {PERIOD_WORDS[state.period]} vs previous
            </p>
            <h2 id="hp-portfolio-title" className="hp-sr">
                Portfolio search trends
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <PreliminaryNotice />
                {totals.paired === 0 ? (
                    <p className="hp-muted">No client has two comparable periods yet.</p>
                ) : (
                    <div className="hp-metrics hp-metrics-wide">
                        <OwnerMetric label="Clicks" value={formatInt(totals.clicks.current)} previous={formatInt(totals.clicks.previous)} delta={<Delta change={pctChange(totals.clicks)} />} />
                        <OwnerMetric label="Impressions" value={formatCompact(totals.impressions.current)} previous={formatCompact(totals.impressions.previous)} delta={<Delta change={pctChange(totals.impressions)} />} />
                        <OwnerMetric label="Avg. position" value={formatPosition(totals.position.current)} previous={formatPosition(totals.position.previous)} delta={<PositionDelta value={positionDelta(totals.position)} />} />
                        <OwnerMetric label="CTR" value={formatCtr(totals.ctr.current)} previous={formatCtr(totals.ctr.previous)} delta={<CtrDelta current={totals.ctr.current} previous={totals.ctr.previous} />} />
                    </div>
                )}
                {totals.spark.length > 1 ? (
                    <div>
                        <Sparkline values={totals.spark} previous={previousShape(totals.spark, ratio)} width={720} height={56} label={`Daily clicks across reporting clients, ${state.model.currentLabel}, previous period dashed`} />
                        <div className="hp-legend" style={{ marginTop: 8 }}>
                            <span><i /> Daily clicks, {state.model.currentLabel}</span>
                            <span><i className="is-prev" /> {state.model.previousLabel}</span>
                        </div>
                    </div>
                ) : null}
                <CoverageLine paired={totals.paired} reporting={totals.reporting} total={totals.total} />
            </div>
            <div className="hp-movers">
                <MoverList title="Biggest decliners" entries={moved.decliners} tone="danger" max={maxMove} empty="No client lost clicks." />
                <MoverList title="Biggest gainers" entries={moved.gainers} tone="success" max={maxMove} empty="No client gained clicks." />
            </div>
            <div className="hp-focus-actions">
                {biggestDecline ? (
                    <button type="button" className="hp-btn hp-btn-primary" onClick={() => actions.openClient(biggestDecline.client.clientId)}>
                        Review {biggestDecline.client.name}
                        <I icon={ArrowRight} />
                    </button>
                ) : null}
                <NavLink href="/workspace" onNavigate={actions.navigate} className="hp-btn hp-btn-secondary">
                    Compare all clients
                </NavLink>
            </div>
        </section>
    );
}

function OwnerMetric({ label, value, previous, delta }: { label: string; value: string; previous: string; delta: ReactNode }) {
    return (
        <div className="hp-stat">
            <div className="hp-stat-label">{label}</div>
            <div className="hp-stat-value">{value}</div>
            <div className="hp-metric-sub">
                {delta}
                <span>was {previous}</span>
            </div>
        </div>
    );
}

function MoverList({ title, entries, tone, max, empty }: { title: string; entries: Array<{ client: ClientSearch; change: number }>; tone: 'danger' | 'success'; max: number; empty: string }) {
    const { actions } = useHome();
    return (
        <div>
            <h3 className="hp-block-title">{title}</h3>
            {entries.length === 0 ? (
                <p className="hp-muted" style={{ fontSize: 13 }}>{empty}</p>
            ) : (
                <ul>
                    {entries.slice(0, 3).map(entry => (
                        <li key={entry.client.clientId}>
                            <button type="button" className="hp-mover" onClick={() => actions.openClient(entry.client.clientId)}>
                                <span className="hp-client-name">{entry.client.name}</span>
                                <span className="hp-bar" aria-hidden="true">
                                    <i style={{ width: `${Math.max(6, (Math.abs(entry.change) / max) * 100)}%`, background: tone === 'danger' ? '#C5293A' : '#087444' }} />
                                </span>
                                <span className="hp-num">
                                    <Delta change={entry.change} />
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

// =====================================================================
// Clients — comparison + direct navigation
// =====================================================================

export function ClientsCard({ onlyIds, title = 'Clients' }: { onlyIds?: string[]; title?: string }) {
    const { state, actions } = useHome();
    const [sort, setSort] = useState<'change' | 'clicks'>('change');
    const scoped = state.model.clients.filter(client => !onlyIds || onlyIds.includes(client.clientId));
    const ranked = scoped.filter(client => hasMeasurement(client));
    const missing = scoped.filter(client => !hasMeasurement(client));
    ranked.sort((a, b) => {
        if (sort === 'clicks') return (b.clicks.current ?? 0) - (a.clicks.current ?? 0);
        const ca = a.comparable ? pctChange(a.clicks) : null;
        const cb = b.comparable ? pctChange(b.clicks) : null;
        if (ca == null && cb == null) return 0;
        if (ca == null) return 1;
        if (cb == null) return -1;
        return ca - cb;
    });
    return (
        <section className="hp-card" aria-labelledby="hp-clients-title">
            <div className="hp-card-head">
                <h2 id="hp-clients-title" className="hp-card-title">
                    {title}
                </h2>
                <div className="hp-seg" role="group" aria-label="Sort clients">
                    <button type="button" aria-pressed={sort === 'change'} onClick={() => setSort('change')}>
                        Biggest drop
                    </button>
                    <button type="button" aria-pressed={sort === 'clicks'} onClick={() => setSort('clicks')}>
                        Clicks
                    </button>
                </div>
            </div>
            <div className="hp-client hp-muted" style={{ minHeight: 24, cursor: 'default', fontSize: 12, fontWeight: 550 }} aria-hidden="true">
                <span>Client</span>
                <span className="hp-num">Clicks</span>
                <span className="hp-num">Change</span>
                <span className="hp-spark-cell" />
            </div>
            <ul className="hp-list" style={{ borderTop: '1px solid #DFE4ED' }}>
                {ranked.map(client => {
                    const change = client.comparable ? pctChange(client.clicks) : null;
                    return (
                        <li key={client.clientId}>
                            <button type="button" className="hp-client" onClick={() => actions.openClient(client.clientId)} aria-label={`${client.name}: ${formatInt(client.clicks.current)} clicks, ${client.comparable ? `change ${change == null ? 'unknown' : formatPct(change)}` : 'not comparable yet'}`}>
                                <span className="hp-client-name">{client.name}</span>
                                <span className="hp-num">{formatCompact(client.clicks.current)}</span>
                                <span className="hp-num">{client.comparable ? <Delta change={change} /> : <span className="hp-muted" style={{ fontSize: 12 }}>No comparison</span>}</span>
                                <span className="hp-spark-cell">
                                    <Sparkline values={client.spark} tone={change != null && change <= -0.1 ? 'danger' : 'accent'} />
                                </span>
                            </button>
                        </li>
                    );
                })}
                {missing.length ? (
                    <li>
                        <div className="hp-client" style={{ cursor: 'default', gridTemplateColumns: '1fr' }}>
                            <span className="hp-muted" style={{ fontSize: 13, whiteSpace: 'normal' }}>
                                <I icon={PlugZap} size={12} /> No search data: {missing.map(client => client.name).join(', ')}. Shown as missing, not zero.
                            </span>
                        </div>
                    </li>
                ) : null}
            </ul>
            <div className="hp-card-foot">
                <NavLink href="/workspace" onNavigate={actions.navigate}>
                    All clients
                    <I icon={ChevronRight} size={12} />
                </NavLink>
            </div>
        </section>
    );
}

// =====================================================================
// Team exceptions — overdue across the team + unassigned
// =====================================================================

export function TeamCard() {
    const { state, actions } = useHome();
    const team = useMemo(() => teamExceptions(state.tasks, state.people, state.today), [state.tasks, state.people, state.today]);
    const [open, setOpen] = useState<string | null>(null);
    const clear = team.overdueCount === 0 && team.unassigned.length === 0;
    return (
        <section className="hp-card" aria-labelledby="hp-team-title">
            <div className="hp-card-head">
                <h2 id="hp-team-title" className="hp-card-title">
                    <I icon={Users} />
                    Team exceptions
                    {!clear ? <span className="hp-count">{team.overdueCount + team.unassigned.length}</span> : null}
                </h2>
            </div>
            {clear ? (
                <p className="hp-card-body" style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#087444' }}>
                    <I icon={CircleCheck} />
                    No overdue work, nothing unassigned.
                </p>
            ) : (
                <ul className="hp-list" style={{ borderTop: '1px solid #DFE4ED' }}>
                    {team.overdue.map(entry => {
                        const key = `p-${entry.person.id}`;
                        const expanded = open === key;
                        return (
                            <li key={key}>
                                <button type="button" className="hp-disclosure" style={{ borderTop: 0, color: '#101933', minHeight: 48 }} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : key)}>
                                    <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="hp-chevron" />
                                    <span className="hp-avatar" aria-hidden="true">{entry.person.initials}</span>
                                    <span style={{ flex: 1, minWidth: 0 }}>
                                        {entry.person.name}
                                        {entry.person.id === state.user.id ? <span className="hp-muted"> (you)</span> : null}
                                    </span>
                                    <Badge tone="danger" icon={CircleAlert}>{entry.tasks.length} overdue</Badge>
                                </button>
                                {expanded ? (
                                    <ul className="hp-list" style={{ borderTop: '1px solid #DFE4ED' }}>
                                        {entry.tasks.map(task => (
                                            <li key={task.id}>
                                                <TaskRow task={task} />
                                            </li>
                                        ))}
                                    </ul>
                                ) : null}
                            </li>
                        );
                    })}
                    {team.unassigned.length ? (
                        <li>
                            <button type="button" className="hp-disclosure" style={{ borderTop: 0, color: '#101933', minHeight: 48 }} aria-expanded={open === 'unassigned'} onClick={() => setOpen(open === 'unassigned' ? null : 'unassigned')}>
                                <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="hp-chevron" />
                                <span className="hp-avatar" style={{ background: '#F6EFE8', color: '#985100' }} aria-hidden="true">
                                    <I icon={UserPlus} />
                                </span>
                                <span style={{ flex: 1 }}>Unassigned</span>
                                <Badge tone="warning">{team.unassigned.length} tasks</Badge>
                            </button>
                            {open === 'unassigned' ? (
                                <ul className="hp-list" style={{ borderTop: '1px solid #DFE4ED' }}>
                                    {team.unassigned.map(task => (
                                        <li key={task.id}>
                                            <div className="hp-row">
                                                <div className="hp-row-lead">
                                                    <span className="hp-sign hp-sign-warning">
                                                        <I icon={UserPlus} />
                                                    </span>
                                                </div>
                                                <div className="hp-row-main">
                                                    <button type="button" className="hp-row-title" onClick={() => actions.openTask(task.id)}>
                                                        {task.title}
                                                    </button>
                                                    <div className="hp-row-meta">
                                                        <span>{task.clientName}</span>
                                                        <span>· {dueLabel(task, state.today)}</span>
                                                    </div>
                                                </div>
                                                <div className="hp-row-trail">
                                                    <button type="button" className="hp-btn hp-btn-ghost hp-btn-sm" onClick={() => actions.assignToMe(task.id)}>
                                                        Assign to me
                                                    </button>
                                                </div>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                        </li>
                    ) : null}
                </ul>
            )}
            <div className="hp-card-foot">
                <NavLink href="/tasks?filter=overdue" onNavigate={actions.navigate}>
                    Overdue in Tasks
                    <I icon={ChevronRight} size={12} />
                </NavLink>
                <NavLink href="/tasks?filter=unassigned" onNavigate={actions.navigate}>
                    Unassigned in Tasks
                    <I icon={ChevronRight} size={12} />
                </NavLink>
            </div>
        </section>
    );
}
