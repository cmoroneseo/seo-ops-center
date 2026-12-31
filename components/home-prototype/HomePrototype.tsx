'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, FlaskConical, Plus, RefreshCw } from 'lucide-react';
import type { Task } from '@/lib/types';
import type { HomeData, Period, Role, Scenario } from '@/lib/home-prototype/types';
import { buildScenario, makeTask, PEOPLE, ROLE_LABEL, SCENARIO_LABEL, USER_FOR_ROLE } from '@/lib/home-prototype/fixtures';
import {
    agencyTotals,
    buildQueue,
    declineSignals,
    dueBucket,
    formatPct,
    formatWeekday,
    isAssignedTo,
    laterTasks,
    linkedInvestigation,
    movers,
    pctChange,
} from '@/lib/home-prototype/logic';
import { HomeContext, type HomeActions, type HomeState } from './context';
import { I, Segmented, Skeleton, Toasts, type ToastItem } from './ui';
import { ClientsCard, FocusCard, MyTasksCard, PortfolioFocus, PulseCard, QueueCard, TeamCard } from './sections';
import { ClientDrawer, TaskDrawer, TaskModal, investigationDraft, type TaskDraft } from './overlays';
import './home-prototype.css';

const ROLES: Role[] = ['manager', 'member', 'owner'];
const SCENARIOS: Scenario[] = ['normal', 'heavy', 'clear', 'issues', 'loading', 'error'];

export default function HomePrototype() {
    const [role, setRole] = useState<Role>('manager');
    const [scenario, setScenario] = useState<Scenario>('normal');
    const [period, setPeriod] = useState<Period>('28d');
    /** Error scenario only: 'failed' → Retry → 'retrying' → 'recovered'. */
    const [retry, setRetry] = useState<'failed' | 'retrying' | 'recovered'>('failed');
    const [toasts, setToasts] = useState<ToastItem[]>([]);
    const toastId = useRef(0);

    const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
        toastId.current += 1;
        const id = toastId.current;
        setToasts(current => [...current.slice(-2), { ...toast, id }]);
    }, []);
    const dismissToast = useCallback((id: number) => setToasts(current => current.filter(toast => toast.id !== id)), []);

    const changeScenario = (next: Scenario) => {
        setScenario(next);
        setRetry('failed');
    };

    useEffect(() => {
        if (retry !== 'retrying') return;
        const id = setTimeout(() => setRetry('recovered'), 900);
        return () => clearTimeout(id);
    }, [retry]);

    const phase: 'loading' | 'error' | 'ready' =
        scenario === 'loading' ? 'loading' : scenario === 'error' ? (retry === 'failed' ? 'error' : retry === 'retrying' ? 'loading' : 'ready') : 'ready';
    const dataScenario: Scenario = scenario === 'error' || scenario === 'loading' ? 'normal' : scenario;

    return (
        <div
            className="hp-root ops-preview ops-cobalt"
            style={{ background: '#F6F8FC', color: '#101933', colorScheme: 'light' }}
            data-role={role}
            data-scenario={scenario}
        >
            <header className="hp-proto" aria-label="Prototype controls">
                <span className="hp-proto-label">
                    <I icon={FlaskConical} size={12} />
                    Prototype — sample data only
                </span>
                <div className="hp-proto-group">
                    <span id="hp-role-label">Role</span>
                    <div className="hp-scroll-x">
                        <Segmented label="Role" value={role} options={ROLES.map(value => ({ value, label: ROLE_LABEL[value] }))} onChange={setRole} />
                    </div>
                </div>
                <div className="hp-proto-group">
                    <span>Scenario</span>
                    <div className="hp-scroll-x">
                        <Segmented label="Scenario" value={scenario} options={SCENARIOS.map(value => ({ value, label: SCENARIO_LABEL[value] }))} onChange={changeScenario} />
                    </div>
                </div>
            </header>

            {phase === 'ready' ? (
                <HomeScreen
                    key={`${dataScenario}-${retry}`}
                    initial={buildScenario(dataScenario)}
                    role={role}
                    period={period}
                    onPeriod={setPeriod}
                    pushToast={pushToast}
                />
            ) : phase === 'loading' ? (
                <LoadingScreen />
            ) : (
                <ErrorScreen onRetry={() => setRetry('retrying')} />
            )}

            <Toasts toasts={toasts} onDismiss={dismissToast} />
        </div>
    );
}

// =====================================================================

function HomeScreen({
    initial,
    role,
    period,
    onPeriod,
    pushToast,
}: {
    initial: HomeData;
    role: Role;
    period: Period;
    onPeriod: (period: Period) => void;
    pushToast: (toast: Omit<ToastItem, 'id'>) => void;
}) {
    const [tasks, setTasks] = useState<Task[]>(initial.tasks);
    const [doneToday, setDoneToday] = useState<string[]>([]);
    const [working, setWorking] = useState<HomeState['working']>(null);
    const [drawer, setDrawer] = useState<{ type: 'client' | 'task'; id: string } | null>(null);
    const [draft, setDraft] = useState<TaskDraft | null>(null);
    const created = useRef(0);

    const user = PEOPLE.find(person => person.id === USER_FOR_ROLE[role])!;
    const model = initial.search[period];
    const today = initial.today;
    const tasksRef = useRef(tasks);
    tasksRef.current = tasks;

    const actions: HomeActions = useMemo(() => {
        const findTask = (id: string) => tasksRef.current.find(task => task.id === id);
        const setStatus = (id: string, status: Task['status']) =>
            setTasks(current => current.map(task => (task.id === id ? { ...task, status, completedAt: status === 'done' ? new Date().toISOString() : undefined } : task)));

        const toggleTask = (id: string) => {
            const task = findTask(id);
            if (!task) return;
            const before = task.status;
            if (before === 'done') {
                setStatus(id, 'todo');
                setDoneToday(current => current.filter(entry => entry !== id));
                pushToast({ text: 'Task reopened', detail: task.title, undo: () => { setStatus(id, 'done'); setDoneToday(current => [...current, id]); } });
            } else {
                setStatus(id, 'done');
                setDoneToday(current => [...current.filter(entry => entry !== id), id]);
                setWorking(current => (current?.taskId === id ? null : current));
                pushToast({ text: 'Marked done', detail: task.title, undo: () => { setStatus(id, before); setDoneToday(current => current.filter(entry => entry !== id)); } });
            }
        };

        const startTask = (id: string) => {
            const task = findTask(id);
            if (!task) return;
            const before = task.status;
            setStatus(id, 'in_progress');
            setWorking({ taskId: id, since: Date.now() });
            setDrawer(null);
            pushToast({ text: 'Started — timer running', detail: 'Sample only: no time is logged', undo: () => { setStatus(id, before); setWorking(null); } });
        };

        const investigate = (clientId: string) => {
            const existing = linkedInvestigation(clientId, tasksRef.current);
            if (existing) {
                setDrawer({ type: 'task', id: existing.id });
                pushToast({ text: 'Already being investigated', detail: 'Opened the existing task instead' });
                return;
            }
            const client = model.clients.find(entry => entry.clientId === clientId);
            if (!client) return;
            setDrawer(null);
            setDraft(
                investigationDraft({
                    clientId,
                    name: client.name,
                    signals: declineSignals(client),
                    currentLabel: model.currentLabel,
                    previousLabel: model.previousLabel,
                    preliminary: model.preliminary,
                    userId: user.id,
                    today,
                }),
            );
        };

        const assignToMe = (id: string) => {
            const task = findTask(id);
            if (!task) return;
            const previous = { assigneeIds: task.assigneeIds, assignees: task.assignees };
            setTasks(current => current.map(entry => (entry.id === id ? { ...entry, assigneeIds: [user.id], assignees: [user.name] } : entry)));
            pushToast({ text: 'Assigned to you', detail: task.title, undo: () => setTasks(current => current.map(entry => (entry.id === id ? { ...entry, ...previous } : entry))) });
        };

        return {
            toggleTask,
            startTask,
            investigate,
            assignToMe,
            openTask: id => setDrawer({ type: 'task', id }),
            openClient: id => setDrawer({ type: 'client', id }),
            newTask: () => {
                setDrawer(null);
                setDraft({ title: '', clientId: initial.clients[0].id, assigneeId: user.id, dueDate: today, priority: 'medium', description: '', signal: false });
            },
            navigate: href => pushToast({ text: `Would open ${href}`, detail: 'Prototype: destination screens are not mocked' }),
        };
    }, [initial.clients, model, pushToast, today, user.id, user.name]);

    const saveDraft = (next: TaskDraft) => {
        created.current += 1;
        const id = `t-new-${created.current}`;
        const task = makeTask({
            id,
            title: next.title,
            client: next.clientId,
            assignee: next.assigneeId || undefined,
            due: next.dueDate || null,
            priority: next.priority,
            description: next.description || undefined,
            signal: next.signal,
            category: next.signal ? 'technical' : 'admin',
        });
        setTasks(current => [...current, task]);
        setDraft(null);
        pushToast({ text: 'Task created', detail: task.title, undo: () => setTasks(current => current.filter(entry => entry.id !== id)) });
    };

    const state: HomeState = { role, user, today, period, model, tasks, people: initial.people, clients: initial.clients, doneToday, working };

    const queue = useMemo(() => buildQueue(role, { tasks, model, userId: user.id, today }), [role, tasks, model, user.id, today]);
    const moved = useMemo(() => movers(model), [model]);
    const head = headline(role, { queue, tasks, model, userId: user.id, today });
    const myClientIds = Array.from(new Set(tasks.filter(task => isAssignedTo(task, user.id)).map(task => task.clientId!).filter(Boolean)));

    return (
        <HomeContext.Provider value={{ state, actions }}>
            <main className="hp-page">
                <div className="hp-head">
                    <div>
                        <p className="hp-eyebrow">
                            <span>Home</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatWeekday(today)}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                                {user.name}, {user.title.toLowerCase()}
                            </span>
                        </p>
                        <h1 className="hp-title">{head.title}</h1>
                        <p className="hp-subtitle">{head.subtitle}</p>
                    </div>
                    <div className="hp-head-actions">
                        <Segmented
                            label="Comparison period"
                            value={period}
                            options={[
                                { value: '7d', label: '7 days' },
                                { value: '28d', label: '28 days' },
                            ]}
                            onChange={onPeriod}
                        />
                        <button type="button" className="hp-btn hp-btn-secondary" onClick={actions.newTask}>
                            <I icon={Plus} />
                            New task
                        </button>
                    </div>
                </div>

                {role === 'manager' ? (
                    <div className="hp-grid">
                        <div className="hp-col">
                            <FocusCard item={queue[0] ?? null} />
                            <QueueCard title="Also needs you" items={queue.slice(1)} laterTasks={laterTasks(tasks, user.id, today)} />
                        </div>
                        <aside className="hp-col" aria-label="Team and portfolio">
                            <TeamCard />
                            <PulseCard />
                            <ClientsCard />
                        </aside>
                    </div>
                ) : role === 'member' ? (
                    <div className="hp-grid">
                        <div className="hp-col">
                            <FocusCard item={queue[0] ?? null} />
                            <MyTasksCard items={queue.slice(1)} />
                        </div>
                        <aside className="hp-col" aria-label="Your clients and portfolio">
                            <ClientsCard onlyIds={myClientIds} title="Your clients" />
                            <PulseCard />
                        </aside>
                    </div>
                ) : (
                    <div className="hp-grid">
                        <div className="hp-col">
                            <PortfolioFocus />
                            <QueueCard title="Accounts that need attention" items={queue} missing={moved.missing} incomparable={moved.incomparable} />
                        </div>
                        <aside className="hp-col" aria-label="Team and clients">
                            <TeamCard />
                            <ClientsCard />
                        </aside>
                    </div>
                )}
            </main>

            <ClientDrawer clientId={drawer?.type === 'client' ? drawer.id : null} onClose={() => setDrawer(null)} />
            <TaskDrawer taskId={drawer?.type === 'task' ? drawer.id : null} onClose={() => setDrawer(null)} />
            <TaskModal draft={draft} onClose={() => setDraft(null)} onSave={saveDraft} />
        </HomeContext.Provider>
    );
}

function plural(count: number, one: string, many: string) {
    return `${count} ${count === 1 ? one : many}`;
}

function headline(role: Role, input: { queue: ReturnType<typeof buildQueue>; tasks: Task[]; model: HomeData['search'][Period]; userId: string; today: string }) {
    const { queue, tasks, model, userId, today } = input;
    const mine = tasks.filter(task => isAssignedTo(task, userId) && task.status !== 'done');
    const overdue = mine.filter(task => dueBucket(task, today) === 'overdue').length;
    const dueToday = mine.filter(task => dueBucket(task, today) === 'today').length;

    if (role === 'manager') {
        const declines = queue.filter(item => item.kind === 'decline');
        const unowned = declines.filter(item => item.kind === 'decline' && !item.decline.linkedTask).length;
        const parts = [
            unowned ? plural(unowned, 'search decline nobody owns', 'search declines nobody owns') : null,
            declines.length - unowned ? `${declines.length - unowned} being investigated` : null,
            overdue ? `${overdue} overdue` : null,
            dueToday ? `${dueToday} due today` : null,
        ].filter(Boolean);
        return {
            title: queue.length === 0 ? 'Nothing needs you right now' : queue.length === 1 ? 'One thing needs you today' : `${queue.length} things need you today`,
            subtitle: parts.length ? parts.join(' · ') : 'Search is steady and your list is clear.',
        };
    }

    if (role === 'member') {
        const later = mine.length - overdue - dueToday;
        const urgent = overdue + dueToday;
        return {
            title: urgent === 0 ? (mine.length ? 'Nothing due today' : 'You’re all caught up') : `${plural(urgent, 'task needs', 'tasks need')} you today`,
            subtitle: [overdue ? `${overdue} overdue` : null, dueToday ? `${dueToday} due today` : null, later ? `${later} later` : null].filter(Boolean).join(' · ') || 'Nothing assigned to you.',
        };
    }

    const totals = agencyTotals(model);
    const change = pctChange(totals.clicks);
    const moved = movers(model);
    const parts = [
        moved.decliners.length ? `${moved.decliners.length} declining` : null,
        moved.gainers.length ? `${moved.gainers.length} gaining` : null,
        moved.incomparable.length ? `${moved.incomparable.length} not comparable` : null,
        moved.missing.length ? `${moved.missing.length} missing data` : null,
    ].filter(Boolean);
    return {
        title:
            change == null
                ? 'No comparable search data yet'
                : `Portfolio clicks ${change >= 0 ? 'up' : 'down'} ${formatPct(Math.abs(change)).replace('+', '')}`,
        subtitle: `${model.currentLabel} vs previous${model.preliminary ? ' (preliminary)' : ''} · ${parts.join(' · ')}`,
    };
}

// =====================================================================

function LoadingScreen() {
    return (
        <main className="hp-page" aria-busy="true" aria-label="Loading Home">
            <p className="hp-sr" role="status">
                Loading your tasks and search data…
            </p>
            <div className="hp-head">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <Skeleton width={220} height={12} />
                    <Skeleton width="min(420px, 80vw)" height={36} />
                    <Skeleton width={260} height={16} />
                </div>
                <Skeleton width={240} height={40} />
            </div>
            <div className="hp-grid">
                <div className="hp-col">
                    <div className="hp-card hp-focus" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        <Skeleton width={200} height={12} />
                        <Skeleton width="70%" height={28} />
                        <div className="hp-evidence">
                            {[0, 1, 2].map(index => (
                                <Skeleton key={index} width="100%" height={80} />
                            ))}
                        </div>
                        <Skeleton width={180} height={40} />
                    </div>
                    <div className="hp-card">
                        <div className="hp-card-head">
                            <Skeleton width={140} height={20} />
                        </div>
                        {[0, 1, 2, 3].map(index => (
                            <div key={index} className="hp-row">
                                <div className="hp-row-lead">
                                    <Skeleton width={20} height={20} />
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    <Skeleton width="60%" height={14} />
                                    <Skeleton width="35%" height={12} />
                                </div>
                                <Skeleton width={88} height={24} />
                            </div>
                        ))}
                    </div>
                </div>
                <div className="hp-col">
                    {[0, 1].map(index => (
                        <div key={index} className="hp-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <Skeleton width={120} height={20} />
                            <Skeleton width="100%" height={48} />
                            <Skeleton width="80%" height={14} />
                            <Skeleton width="60%" height={14} />
                        </div>
                    ))}
                </div>
            </div>
        </main>
    );
}

function ErrorScreen({ onRetry }: { onRetry: () => void }) {
    return (
        <main className="hp-page">
            <div className="hp-card">
                <div className="hp-error" role="alert">
                    <span className="hp-empty-icon">
                        <I icon={CircleAlert} size={20} />
                    </span>
                    <h1 className="hp-empty-title">We couldn’t load Home</h1>
                    <p className="hp-muted">
                        Your tasks and search data didn’t arrive, so nothing is shown rather than numbers that could be out of date. Nothing was changed.
                    </p>
                    <button type="button" className="hp-btn hp-btn-dark" onClick={onRetry}>
                        <I icon={RefreshCw} />
                        Try again
                    </button>
                </div>
            </div>
        </main>
    );
}
