import type { Task } from '../types';
import type {
    ClientSearch,
    DeclineGroup,
    DeclineSignal,
    DueBucket,
    MetricPair,
    Person,
    QueueItem,
    Role,
    SearchModel,
} from './types';

/** Pure Home logic. No React, no network. */

export const DECLINE_PCT = -0.1;
export const DECLINE_POSITION = 1;

const DAY = 86_400_000;

function utc(iso: string): number {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
}

export function daysBetween(from: string, to: string): number {
    return Math.round((utc(to) - utc(from)) / DAY);
}

export function addDaysIso(iso: string, days: number): string {
    return new Date(utc(iso) + days * DAY).toISOString().slice(0, 10);
}

export function dueBucket(task: Task, today: string): DueBucket {
    if (task.status === 'done') return 'done';
    if (!task.dueDate) return 'undated';
    const diff = daysBetween(today, task.dueDate);
    if (diff < 0) return 'overdue';
    if (diff === 0) return 'today';
    return 'upcoming';
}

export function isAssignedTo(task: Task, userId: string): boolean {
    return (task.assigneeIds ?? []).includes(userId);
}

export function isUnassigned(task: Task): boolean {
    return (task.assigneeIds ?? []).length === 0;
}

/** Fraction change, or null when a percent would be invented (missing or zero baseline). */
export function pctChange(pair: MetricPair): number | null {
    if (pair.current == null || pair.previous == null || pair.previous === 0) return null;
    return (pair.current - pair.previous) / pair.previous;
}

export function positionDelta(pair: MetricPair): number | null {
    if (pair.current == null || pair.previous == null) return null;
    return pair.current - pair.previous;
}

export function hasMeasurement(client: ClientSearch): boolean {
    return client.status === 'ok' && client.clicks.current != null;
}

/** An open investigation task already linked to this client's search decline. */
export function linkedInvestigation(clientId: string, tasks: readonly Task[]): Task | null {
    return (
        tasks.find(
            task =>
                task.status !== 'done' &&
                task.clientId === clientId &&
                task.customFields?.signal === 'search-decline',
        ) ?? null
    );
}

export function declineSignals(client: ClientSearch): DeclineSignal[] {
    if (!hasMeasurement(client) || !client.comparable) return [];
    const signals: DeclineSignal[] = [];
    for (const kind of ['clicks', 'impressions'] as const) {
        const change = pctChange(client[kind]);
        if (change != null && change <= DECLINE_PCT) {
            signals.push({ kind, previous: client[kind].previous!, current: client[kind].current!, change });
        }
    }
    const delta = positionDelta(client.position);
    if (delta != null && delta >= DECLINE_POSITION) {
        signals.push({ kind: 'position', previous: client.position.previous!, current: client.position.current!, change: delta });
    }
    return signals;
}

function severityOf(signals: readonly DeclineSignal[]): number {
    return signals.reduce((worst, signal) => {
        const weight = signal.kind === 'position' ? signal.change / 10 : -signal.change;
        return Math.max(worst, weight);
    }, 0);
}

/** One group per client: clicks, impressions and position never split attention across rows. */
export function declineGroups(model: SearchModel, tasks: readonly Task[]): DeclineGroup[] {
    return model.clients
        .map(client => {
            const signals = declineSignals(client);
            return {
                clientId: client.clientId,
                name: client.name,
                signals,
                severity: severityOf(signals),
                preliminary: model.preliminary,
                linkedTask: linkedInvestigation(client.clientId, tasks),
            };
        })
        .filter(group => group.signals.length > 0)
        .sort((a, b) => b.severity - a.severity);
}

const PRIORITY_WEIGHT: Record<string, number> = { urgent: 12, high: 8, medium: 4, low: 0 };

function taskItem(task: Task, today: string): QueueItem {
    const bucket = dueBucket(task, today);
    const daysLate = bucket === 'overdue' ? daysBetween(task.dueDate!, today) : 0;
    const priority = PRIORITY_WEIGHT[task.priority] ?? 0;
    let score = 0;
    if (bucket === 'overdue') score = 100 + daysLate * 5 + priority;
    else if (bucket === 'today') score = 70 + priority;
    else if (bucket === 'upcoming') score = 40 - Math.min(30, daysBetween(today, task.dueDate!)) + priority / 4;
    else if (bucket === 'undated') score = 5 + priority / 4;
    if (task.status === 'in_progress' && bucket !== 'done') score += 3;
    return { kind: 'task', id: task.id, score, task, bucket, daysLate };
}

function declineItem(decline: DeclineGroup): QueueItem {
    const score = decline.linkedTask ? 30 + decline.severity * 10 : 90 + decline.severity * 100;
    return { kind: 'decline', id: `decline-${decline.clientId}`, score, decline };
}

/**
 * What needs this person, most important first.
 * - manager: declines + own overdue/due-today tasks
 * - member: every open task assigned to them
 * - owner: every decline (team progress is in the rail)
 */
export function buildQueue(role: Role, input: { tasks: readonly Task[]; model: SearchModel; userId: string; today: string }): QueueItem[] {
    const { tasks, model, userId, today } = input;
    const mine = tasks.filter(task => task.status !== 'done' && isAssignedTo(task, userId)).map(task => taskItem(task, today));
    const declines = declineGroups(model, tasks).map(declineItem);
    let items: QueueItem[];
    if (role === 'manager') {
        items = [...declines, ...mine.filter(item => item.kind === 'task' && (item.bucket === 'overdue' || item.bucket === 'today'))];
    } else if (role === 'member') {
        items = mine;
    } else {
        items = declines;
    }
    return items.sort((a, b) => b.score - a.score);
}

/** Manager's own tasks that are not urgent today, shown under the queue. */
export function laterTasks(tasks: readonly Task[], userId: string, today: string): Task[] {
    return tasks
        .filter(task => isAssignedTo(task, userId))
        .filter(task => {
            const bucket = dueBucket(task, today);
            return bucket === 'upcoming' || bucket === 'undated';
        })
        .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
}

export interface AgencyTotals {
    clicks: MetricPair;
    impressions: MetricPair;
    ctr: MetricPair;
    position: MetricPair;
    /** Clients included in the comparison. */
    paired: number;
    /** Clients with a current measurement. */
    reporting: number;
    total: number;
    spark: number[];
}

/** Totals compare only clients that have both windows, so a new or broken client never reads as a decline. */
export function agencyTotals(model: SearchModel): AgencyTotals {
    const measured = model.clients.filter(hasMeasurement);
    const paired = measured.filter(client => client.comparable && client.clicks.previous != null);
    const sum = (list: ClientSearch[], key: 'clicks' | 'impressions', side: 'current' | 'previous') =>
        list.reduce((total, client) => total + (client[key][side] ?? 0), 0);
    const weighted = (list: ClientSearch[], side: 'current' | 'previous') => {
        const impressions = sum(list, 'impressions', side);
        if (impressions === 0) return null;
        return list.reduce((total, client) => total + (client.position[side] ?? 0) * (client.impressions[side] ?? 0), 0) / impressions;
    };
    const clicks = { current: sum(paired, 'clicks', 'current'), previous: sum(paired, 'clicks', 'previous') };
    const impressions = { current: sum(paired, 'impressions', 'current'), previous: sum(paired, 'impressions', 'previous') };
    const length = Math.max(0, ...measured.map(client => client.spark.length));
    const spark = Array.from({ length }, (_, index) => measured.reduce((total, client) => total + (client.spark[index] ?? 0), 0));
    return {
        clicks,
        impressions,
        ctr: {
            current: impressions.current ? clicks.current / impressions.current : null,
            previous: impressions.previous ? clicks.previous / impressions.previous : null,
        },
        position: { current: weighted(paired, 'current'), previous: weighted(paired, 'previous') },
        paired: paired.length,
        reporting: measured.length,
        total: model.clients.length,
        spark,
    };
}

export interface Movers {
    gainers: Array<{ client: ClientSearch; change: number }>;
    decliners: Array<{ client: ClientSearch; change: number }>;
    incomparable: ClientSearch[];
    missing: ClientSearch[];
}

/** Biggest click movers. Missing and incomparable clients are listed separately, never ranked. */
export function movers(model: SearchModel): Movers {
    const ranked = model.clients
        .filter(client => hasMeasurement(client) && client.comparable)
        .map(client => ({ client, change: pctChange(client.clicks) }))
        .filter((entry): entry is { client: ClientSearch; change: number } => entry.change != null);
    return {
        gainers: ranked.filter(entry => entry.change > 0).sort((a, b) => b.change - a.change),
        decliners: ranked.filter(entry => entry.change < 0).sort((a, b) => a.change - b.change),
        incomparable: model.clients.filter(client => hasMeasurement(client) && !client.comparable),
        missing: model.clients.filter(client => !hasMeasurement(client)),
    };
}

export interface TeamExceptions {
    overdue: Array<{ person: Person; tasks: Task[] }>;
    overdueCount: number;
    unassigned: Task[];
}

export function teamExceptions(tasks: readonly Task[], people: readonly Person[], today: string): TeamExceptions {
    const open = tasks.filter(task => task.status !== 'done');
    const overdue = people
        .map(person => ({
            person,
            tasks: open.filter(task => isAssignedTo(task, person.id) && dueBucket(task, today) === 'overdue'),
        }))
        .filter(entry => entry.tasks.length > 0)
        .sort((a, b) => b.tasks.length - a.tasks.length);
    return {
        overdue,
        overdueCount: overdue.reduce((total, entry) => total + entry.tasks.length, 0),
        unassigned: open.filter(isUnassigned),
    };
}

// ---------- formatting ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function formatDay(iso: string): string {
    const [, m, d] = iso.slice(0, 10).split('-').map(Number);
    return `${MONTHS[m - 1]} ${d}`;
}

export function formatWeekday(iso: string): string {
    return `${WEEKDAYS[new Date(utc(iso)).getUTCDay()]}, ${formatDay(iso)}`;
}

export function formatInt(value: number | null): string {
    return value == null ? '—' : Math.round(value).toLocaleString('en-US');
}

export function formatCompact(value: number | null): string {
    if (value == null) return '—';
    if (Math.abs(value) >= 10_000) return `${(value / 1000).toFixed(value >= 100_000 ? 0 : 1)}k`;
    return formatInt(value);
}

export function formatPct(change: number | null): string {
    if (change == null) return '—';
    const pct = change * 100;
    const rounded = Math.abs(pct) >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10;
    return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)}%`;
}

export function formatPosition(value: number | null): string {
    return value == null ? '—' : value.toFixed(1);
}

export function formatCtr(value: number | null): string {
    return value == null ? '—' : `${(value * 100).toFixed(1)}%`;
}

export function dueLabel(task: Task, today: string): string {
    if (task.status === 'done') return 'Done';
    if (!task.dueDate) return 'No due date';
    const diff = daysBetween(today, task.dueDate);
    if (diff < -1) return `${-diff} days overdue`;
    if (diff === -1) return '1 day overdue';
    if (diff === 0) return 'Due today';
    if (diff === 1) return 'Due tomorrow';
    if (diff < 7) return `Due ${WEEKDAYS[new Date(utc(task.dueDate)).getUTCDay()]}`;
    return `Due ${formatDay(task.dueDate)}`;
}

export const SIGNAL_LABEL: Record<DeclineSignal['kind'], string> = {
    clicks: 'Clicks',
    impressions: 'Impressions',
    position: 'Avg. position',
};

export function describeSignal(signal: DeclineSignal): string {
    if (signal.kind === 'position') {
        return `Avg. position ${formatPosition(signal.previous)} → ${formatPosition(signal.current)}`;
    }
    return `${SIGNAL_LABEL[signal.kind]} ${formatPct(signal.change)} (${formatInt(signal.previous)} → ${formatInt(signal.current)})`;
}

export function shortSignal(signal: DeclineSignal): string {
    if (signal.kind === 'position') return `Position ${formatPosition(signal.previous)} → ${formatPosition(signal.current)}`;
    return `${SIGNAL_LABEL[signal.kind]} ${formatPct(signal.change)}`;
}
