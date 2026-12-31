'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, ExternalLink, FileSearch, Info, Play, PlugZap, Scale } from 'lucide-react';
import type { Task } from '@/lib/types';
import type { DeclineSignal } from '@/lib/home-prototype/types';
import {
    addDaysIso,
    declineSignals,
    describeSignal,
    dueLabel,
    formatCtr,
    formatInt,
    formatPosition,
    hasMeasurement,
    linkedInvestigation,
    pctChange,
    positionDelta,
} from '@/lib/home-prototype/logic';
import { useHome } from './context';
import { Badge, Checkbox, Delta, I, NavLink, Overlay, Sparkline } from './ui';

// ---------- client / decline drawer ----------

export function ClientDrawer({ clientId, onClose }: { clientId: string | null; onClose: () => void }) {
    const { state, actions } = useHome();
    const client = state.model.clients.find(entry => entry.clientId === clientId);
    const meta = state.clients.find(entry => entry.id === clientId);
    if (!clientId || !client) return null;
    const signals = declineSignals(client);
    const linked = linkedInvestigation(client.clientId, state.tasks);
    const openTasks = state.tasks.filter(task => task.clientId === client.clientId && task.status !== 'done' && task.id !== linked?.id);
    const measured = hasMeasurement(client);

    const footer = (
        <>
            {signals.length > 0 ? (
                linked ? (
                    <button type="button" className="hp-btn hp-btn-primary" onClick={() => actions.openTask(linked.id)}>
                        Open investigation task
                    </button>
                ) : (
                    <button type="button" className="hp-btn hp-btn-primary" onClick={() => actions.investigate(client.clientId)}>
                        <I icon={FileSearch} />
                        Create investigation task
                    </button>
                )
            ) : null}
            <NavLink href={`/workspace/${client.clientId}`} onNavigate={actions.navigate} className="hp-btn hp-btn-secondary">
                Open client
            </NavLink>
            <NavLink href={`/workspace/${client.clientId}?tab=search`} onNavigate={actions.navigate} className="hp-btn hp-btn-ghost">
                Search performance
                <I icon={ExternalLink} />
            </NavLink>
        </>
    );

    return (
        <Overlay
            kind="drawer"
            open
            onClose={onClose}
            title={client.name}
            subtitle={`${client.domain}${meta ? ` · Account manager: ${meta.accountManager}` : ''}`}
            footer={footer}
        >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {signals.length ? <Badge tone="danger" icon={CircleAlert}>Search declining</Badge> : null}
                {measured && client.comparable && signals.length === 0 ? <Badge tone="success" icon={CircleCheck}>No decline</Badge> : null}
                {state.model.preliminary && measured ? <Badge tone="warning" icon={Info}>Preliminary data</Badge> : null}
                {!client.comparable && measured ? <Badge tone="neutral" icon={Scale}>Not comparable</Badge> : null}
                {!measured ? <Badge tone="warning" icon={PlugZap}>No search data</Badge> : null}
            </div>

            {!measured ? (
                <p className="hp-notice hp-notice-warning">
                    <I icon={PlugZap} />
                    <span>{client.statusNote}. Nothing is shown as zero — reconnect Search Console to start measuring.</span>
                </p>
            ) : (
                <>
                    <div>
                        <h3 className="hp-block-title">
                            {state.model.currentLabel} vs {state.model.previousLabel}
                        </h3>
                        {!client.comparable ? (
                            <p className="hp-notice hp-notice-neutral" style={{ marginBottom: 12 }}>
                                <I icon={Scale} />
                                <span>{client.comparabilityNote}. Changes are hidden so a short history doesn’t read as growth or decline.</span>
                            </p>
                        ) : null}
                        <dl className="hp-kv">
                            <MetricLine label="Clicks" current={formatInt(client.clicks.current)} previous={formatInt(client.clicks.previous)} delta={client.comparable ? <Delta change={pctChange(client.clicks)} /> : null} />
                            <MetricLine label="Impressions" current={formatInt(client.impressions.current)} previous={formatInt(client.impressions.previous)} delta={client.comparable ? <Delta change={pctChange(client.impressions)} /> : null} />
                            <MetricLine
                                label="Avg. position"
                                current={formatPosition(client.position.current)}
                                previous={formatPosition(client.position.previous)}
                                delta={client.comparable ? <Delta change={positionDelta(client.position)} invert format={v => `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`} /> : null}
                            />
                            <MetricLine
                                label="CTR"
                                current={formatCtr(client.ctr.current)}
                                previous={formatCtr(client.ctr.previous)}
                                delta={
                                    client.comparable && client.ctr.current != null && client.ctr.previous != null ? (
                                        <Delta change={client.ctr.current - client.ctr.previous} format={v => `${v > 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)} pts`} />
                                    ) : null
                                }
                            />
                        </dl>
                    </div>
                    <div>
                        <h3 className="hp-block-title">Daily clicks</h3>
                        <Sparkline values={client.spark} width={400} height={56} tone={signals.some(signal => signal.kind === 'clicks') ? 'danger' : 'accent'} label={`Daily clicks for ${client.name}`} />
                    </div>
                </>
            )}

            {signals.length ? (
                <div>
                    <h3 className="hp-block-title">Why it’s flagged</h3>
                    <ul style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {signals.map(signal => (
                            <li key={signal.kind} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                <span style={{ color: '#C5293A', display: 'inline-flex' }}>
                                    <I icon={CircleAlert} />
                                </span>
                                {describeSignal(signal)}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

            {measured && client.queries.length ? (
                <div>
                    <h3 className="hp-block-title">Top queries this period</h3>
                    <dl className="hp-kv" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
                        {client.queries.map(query => (
                            <div key={query.query} style={{ display: 'contents' }}>
                                <dt style={{ color: '#101933' }}>{query.query}</dt>
                                <dd>{formatInt(query.clicks)} clicks</dd>
                            </div>
                        ))}
                    </dl>
                </div>
            ) : null}

            {linked ? (
                <div>
                    <h3 className="hp-block-title">Already being investigated</h3>
                    <MiniTask task={linked} />
                </div>
            ) : null}

            <div>
                <h3 className="hp-block-title">Open tasks for this client ({openTasks.length})</h3>
                {openTasks.length === 0 ? (
                    <p className="hp-muted">No other open tasks.</p>
                ) : (
                    <ul style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {openTasks.map(task => (
                            <li key={task.id}>
                                <MiniTask task={task} />
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Overlay>
    );
}

function MetricLine({ label, current, previous, delta }: { label: string; current: string; previous: string; delta: ReactNode }) {
    return (
        <>
            <dt>{label}</dt>
            <dd>
                <strong style={{ fontWeight: 600 }}>{current}</strong> <span className="hp-muted">was {previous}</span>
            </dd>
            <dd style={{ minWidth: 72 }}>{delta ?? <span className="hp-muted">—</span>}</dd>
        </>
    );
}

function MiniTask({ task }: { task: Task }) {
    const { state, actions } = useHome();
    const assignee = state.people.find(person => person.id === task.assigneeIds?.[0]);
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: -12 }}>
            <Checkbox checked={task.status === 'done'} label={task.status === 'done' ? `Reopen ${task.title}` : `Mark ${task.title} done`} onChange={() => actions.toggleTask(task.id)} />
            <div className="hp-row-main" style={{ flex: 1 }}>
                <button type="button" className="hp-row-title" onClick={() => actions.openTask(task.id)}>
                    {task.title}
                </button>
                <div className="hp-row-meta">
                    <span>{assignee ? assignee.name : 'Unassigned'}</span>
                    <span>· {task.status === 'in_progress' ? 'In progress' : dueLabel(task, state.today)}</span>
                </div>
            </div>
        </div>
    );
}

// ---------- task drawer ----------

export function TaskDrawer({ taskId, onClose }: { taskId: string | null; onClose: () => void }) {
    const { state, actions } = useHome();
    const task = state.tasks.find(entry => entry.id === taskId);
    if (!taskId || !task) return null;
    const done = task.status === 'done';
    const assignee = state.people.find(person => person.id === task.assigneeIds?.[0]);
    const working = state.working?.taskId === task.id;
    const footer = (
        <>
            <button type="button" className="hp-btn hp-btn-primary" onClick={() => actions.toggleTask(task.id)}>
                <I icon={CircleCheck} />
                {done ? 'Reopen task' : 'Mark done'}
            </button>
            {!done && !working && assignee?.id === state.user.id ? (
                <button type="button" className="hp-btn hp-btn-secondary" onClick={() => actions.startTask(task.id)}>
                    <I icon={Play} />
                    Start
                </button>
            ) : null}
            {!assignee && !done ? (
                <button type="button" className="hp-btn hp-btn-secondary" onClick={() => actions.assignToMe(task.id)}>
                    Assign to me
                </button>
            ) : null}
            <NavLink href={`/tasks?task=${task.id}`} onNavigate={actions.navigate} className="hp-btn hp-btn-ghost">
                Open in Tasks
                <I icon={ExternalLink} />
            </NavLink>
        </>
    );
    return (
        <Overlay kind="drawer" open onClose={onClose} title={task.title} subtitle={task.clientName} footer={footer}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {done ? <Badge tone="success" icon={CircleCheck}>Done</Badge> : working ? <Badge tone="info">Working now</Badge> : task.status === 'in_progress' ? <Badge tone="info">In progress</Badge> : <Badge tone="neutral">To do</Badge>}
                {task.customFields?.signal === 'search-decline' ? <Badge tone="danger" icon={FileSearch}>Search investigation</Badge> : null}
            </div>
            <dl className="hp-kv" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
                <dt>Client</dt>
                <dd>
                    {task.clientId ? (
                        <button type="button" className="hp-link" onClick={() => actions.openClient(task.clientId!)}>
                            {task.clientName}
                        </button>
                    ) : (
                        '—'
                    )}
                </dd>
                <dt>Assignee</dt>
                <dd>{assignee?.name ?? 'Unassigned'}</dd>
                <dt>Due</dt>
                <dd>{dueLabel(task, state.today)}</dd>
                <dt>Priority</dt>
                <dd style={{ textTransform: 'capitalize' }}>{task.priority}</dd>
                {task.estimatedHours ? (
                    <>
                        <dt>Estimate</dt>
                        <dd>{task.estimatedHours} h</dd>
                    </>
                ) : null}
            </dl>
            {task.description ? (
                <div>
                    <h3 className="hp-block-title">Notes</h3>
                    <p style={{ whiteSpace: 'pre-line' }}>{task.description}</p>
                </div>
            ) : null}
        </Overlay>
    );
}

// ---------- new task / investigation modal ----------

export interface TaskDraft {
    title: string;
    clientId: string;
    assigneeId: string;
    dueDate: string;
    priority: Task['priority'];
    description: string;
    signal: boolean;
}

export function investigationDraft(input: { clientId: string; name: string; signals: DeclineSignal[]; currentLabel: string; previousLabel: string; preliminary: boolean; userId: string; today: string }): TaskDraft {
    const lines = [
        `Search decline flagged on Home (${input.currentLabel} vs ${input.previousLabel}):`,
        ...input.signals.map(signal => `• ${describeSignal(signal)}`),
        ...(input.preliminary ? ['Note: the latest days are preliminary Search Console data.'] : []),
        '',
        'Check: lost rankings on top queries, recent site changes, indexing, and competitor movement.',
    ];
    return {
        title: `Investigate ${input.name} search decline`,
        clientId: input.clientId,
        assigneeId: input.userId,
        dueDate: addDaysIso(input.today, 2),
        priority: 'high',
        description: lines.join('\n'),
        signal: true,
    };
}

export function TaskModal({ draft, onClose, onSave }: { draft: TaskDraft | null; onClose: () => void; onSave: (draft: TaskDraft) => void }) {
    if (!draft) return null;
    return <TaskForm key={draft.title + draft.clientId} initial={draft} onClose={onClose} onSave={onSave} />;
}

function TaskForm({ initial, onClose, onSave }: { initial: TaskDraft; onClose: () => void; onSave: (draft: TaskDraft) => void }) {
    const { state } = useHome();
    const [draft, setDraft] = useState(initial);
    const [error, setError] = useState(false);
    const set = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => setDraft(current => ({ ...current, [key]: value }));
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (!draft.title.trim()) {
            setError(true);
            document.getElementById('hp-task-title')?.focus();
            return;
        }
        onSave({ ...draft, title: draft.title.trim() });
    };
    return (
        <Overlay
            kind="dialog"
            open
            onClose={onClose}
            title={initial.signal ? 'New investigation task' : 'New task'}
            subtitle={initial.signal ? 'Prefilled from the search decline. Edit anything before saving.' : 'Saved to this prototype only.'}
            footer={
                <>
                    <button type="submit" form="hp-task-form" className="hp-btn hp-btn-primary">
                        Create task
                    </button>
                    <button type="button" className="hp-btn hp-btn-secondary" onClick={onClose}>
                        Cancel
                    </button>
                </>
            }
        >
            <form id="hp-task-form" onSubmit={submit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="hp-field">
                    <label htmlFor="hp-task-title">Title</label>
                    <input
                        id="hp-task-title"
                        data-autofocus
                        className="hp-input"
                        value={draft.title}
                        aria-invalid={error && !draft.title.trim() ? true : undefined}
                        aria-describedby={error ? 'hp-task-title-error' : undefined}
                        onChange={event => set('title', event.target.value)}
                    />
                    {error && !draft.title.trim() ? (
                        <p id="hp-task-title-error" className="hp-field-error">
                            <I icon={CircleAlert} />
                            Add a title so the task can be found later.
                        </p>
                    ) : null}
                </div>
                <div className="hp-field-row">
                    <div className="hp-field">
                        <label htmlFor="hp-task-client">Client</label>
                        <select id="hp-task-client" className="hp-input" value={draft.clientId} onChange={event => set('clientId', event.target.value)}>
                            {state.clients.map(client => (
                                <option key={client.id} value={client.id}>
                                    {client.clientName}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="hp-field">
                        <label htmlFor="hp-task-assignee">Assignee</label>
                        <select id="hp-task-assignee" className="hp-input" value={draft.assigneeId} onChange={event => set('assigneeId', event.target.value)}>
                            <option value="">Unassigned</option>
                            {state.people.map(person => (
                                <option key={person.id} value={person.id}>
                                    {person.name}
                                    {person.id === state.user.id ? ' (you)' : ''}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
                <div className="hp-field-row">
                    <div className="hp-field">
                        <label htmlFor="hp-task-due">Due date</label>
                        <input id="hp-task-due" type="date" className="hp-input" value={draft.dueDate} onChange={event => set('dueDate', event.target.value)} />
                    </div>
                    <div className="hp-field">
                        <label htmlFor="hp-task-priority">Priority</label>
                        <select id="hp-task-priority" className="hp-input" value={draft.priority} onChange={event => set('priority', event.target.value as Task['priority'])}>
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                            <option value="urgent">Urgent</option>
                        </select>
                    </div>
                </div>
                <div className="hp-field">
                    <label htmlFor="hp-task-notes">Notes</label>
                    <textarea id="hp-task-notes" className="hp-input" rows={initial.signal ? 7 : 3} value={draft.description} onChange={event => set('description', event.target.value)} />
                </div>
            </form>
        </Overlay>
    );
}
