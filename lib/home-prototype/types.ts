import type { ClientProject, Task } from '../types';

/** Home prototype only. Sample data, never loaded from Supabase. */

export type Role = 'manager' | 'member' | 'owner';
export type Scenario = 'normal' | 'heavy' | 'clear' | 'issues' | 'loading' | 'error';
export type Period = '7d' | '28d';

export interface Person {
    id: string;
    name: string;
    initials: string;
    title: string;
}

/** The slice of `ClientProject` Home needs. */
export type HomeClient = Pick<ClientProject, 'id' | 'clientName' | 'domain' | 'accountManager' | 'accountManagerId' | 'tier' | 'status'>;

export interface MetricPair {
    current: number | null;
    previous: number | null;
}

export type SearchStatus = 'ok' | 'stale' | 'not_synced' | 'sync_error';

export interface ClientSearch {
    clientId: string;
    name: string;
    domain: string;
    status: SearchStatus;
    /** Why there is no measurement, in words. Never shown as 0. */
    statusNote: string | null;
    clicks: MetricPair;
    impressions: MetricPair;
    /** Fraction, 0.034 = 3.4%. */
    ctr: MetricPair;
    position: MetricPair;
    /** False when the previous window does not cover the same days. No percent is shown then. */
    comparable: boolean;
    comparabilityNote: string | null;
    /** Daily clicks for the current window. */
    spark: number[];
    queries: Array<{ query: string; clicks: number }>;
}

export interface SearchModel {
    period: Period;
    currentLabel: string;
    previousLabel: string;
    throughDate: string;
    /** Search Console may still revise the most recent days. */
    preliminary: boolean;
    preliminaryNote: string | null;
    clients: ClientSearch[];
}

export interface HomeData {
    today: string;
    people: Person[];
    clients: HomeClient[];
    tasks: Task[];
    search: Record<Period, SearchModel>;
}

export type SignalKind = 'clicks' | 'impressions' | 'position';

export interface DeclineSignal {
    kind: SignalKind;
    previous: number;
    current: number;
    /** Fraction for clicks/impressions (-0.31), places for position (+2.8 = worse). */
    change: number;
}

export interface DeclineGroup {
    clientId: string;
    name: string;
    signals: DeclineSignal[];
    /** 0..1+, larger is worse. Used for ranking only. */
    severity: number;
    preliminary: boolean;
    linkedTask: Task | null;
}

export type DueBucket = 'overdue' | 'today' | 'upcoming' | 'undated' | 'done';

export type QueueItem =
    | { kind: 'decline'; id: string; score: number; decline: DeclineGroup }
    | { kind: 'task'; id: string; score: number; task: Task; bucket: DueBucket; daysLate: number };
