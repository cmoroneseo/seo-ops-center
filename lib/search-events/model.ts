/**
 * One row of public.search_events (migration 181). Google rows are shared by
 * every agency; manual rows are one agency's notes. startedAt is null until
 * something actually started, so a preannounced update is never a cause.
 */

export const SEARCH_EVENT_KINDS = [
    'core_update',
    'spam_update',
    'other_ranking_update',
    'search_outage',
    'gsc_data_issue',
    'ai_model_change',
    'rank_tracker_outage',
    'other',
] as const;
export type SearchEventKind = typeof SEARCH_EVENT_KINDS[number];

/** The kinds a person can log by hand. Google updates come from Google. */
export const MANUAL_EVENT_KINDS = ['gsc_data_issue', 'ai_model_change', 'rank_tracker_outage', 'other'] as const;
export type ManualEventKind = typeof MANUAL_EVENT_KINDS[number];

export type SearchEventStatus = 'announced' | 'rolling_out' | 'complete';
export type SearchEventSource = 'google_status' | 'manual';

export interface SearchEvent {
    id: string;
    source: SearchEventSource;
    kind: SearchEventKind;
    title: string;
    status: SearchEventStatus;
    announcedAt: string | null;
    startedAt: string | null;
    endedAt: string | null;
    sourceUrl: string | null;
    /** Who added a team note. Null for Google events. */
    addedBy: string | null;
}

export const KIND_LABELS: Record<SearchEventKind, string> = {
    core_update: 'Google core update',
    spam_update: 'Google spam update',
    other_ranking_update: 'Other Google update',
    search_outage: 'Google Search problem',
    gsc_data_issue: 'Search Console data problem',
    ai_model_change: 'AI model change',
    rank_tracker_outage: 'Rank tracker outage',
    other: 'Other',
};

/** Short status for a pill. Google problems and team notes are "ongoing" rather than "rolling out". */
export function statusLabel(event: Pick<SearchEvent, 'kind' | 'status' | 'source'>): string {
    if (event.status === 'announced') return 'Announced';
    if (event.status === 'complete') return 'Complete';
    return event.source === 'google_status' && event.kind !== 'search_outage' ? 'Rolling out' : 'Ongoing';
}

export function isManualKind(value: unknown): value is ManualEventKind {
    return typeof value === 'string' && (MANUAL_EVENT_KINDS as readonly string[]).includes(value);
}

export function isEventKind(value: unknown): value is SearchEventKind {
    return typeof value === 'string' && (SEARCH_EVENT_KINDS as readonly string[]).includes(value);
}
