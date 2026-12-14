import { KIND_LABELS, type SearchEvent } from './model.ts';
import { eventDates, eventDay } from './present.ts';

/** A marked span on a daily chart. from/to are dates that exist on the chart. */
export interface ChartEventMarker {
    id: string;
    title: string;
    google: boolean;
    /** Still going on: drawn as a striped band to the last day. */
    ongoing: boolean;
    from: string;
    to: string;
    /** "Nov 10 – 24, 2026" */
    dates: string;
    event: Pick<SearchEvent, 'kind' | 'status' | 'source'>;
    /** One plain-English line for under the chart. */
    note: string;
}

function note(event: SearchEvent): string {
    const dates = eventDates(event);
    if (event.source === 'manual') return `${KIND_LABELS[event.kind]}: ${event.title} (${dates}).`;
    const ongoing = event.status === 'rolling_out';
    if (event.kind === 'search_outage') {
        return ongoing
            ? `Google is reporting a Search problem since ${eventDay(event.startedAt!)}: ${event.title}.`
            : `Google reported a Search problem (${dates}): ${event.title}.`;
    }
    return ongoing
        ? `Google started the ${event.title} on ${eventDay(event.startedAt!)}. It is still rolling out, so changes since then may not settle until it finishes.`
        : `Google’s ${event.title} ran ${dates} and is complete.`;
}

/**
 * Events that overlap a chart's days. An event that has not started (a
 * preannounced Google update) is never drawn: it cannot explain a change yet.
 * A span that is still going on runs to the last day on the chart.
 */
export function chartEventMarkers(events: readonly SearchEvent[], dates: readonly string[]): ChartEventMarker[] {
    const days = [...dates].sort();
    if (days.length === 0) return [];
    const first = days[0];
    const last = days[days.length - 1];
    return events.flatMap(event => {
        if (event.status === 'announced' || !event.startedAt) return [];
        const start = event.startedAt.slice(0, 10);
        const end = event.endedAt ? event.endedAt.slice(0, 10) : last;
        if (start > last || end < first) return [];
        const from = days.find(day => day >= start) ?? first;
        const to = [...days].reverse().find(day => day <= end) ?? last;
        if (from > to) return [];
        return [{
            id: event.id,
            title: event.title,
            google: event.source === 'google_status',
            ongoing: event.status === 'rolling_out',
            from,
            to,
            dates: eventDates(event),
            event: { kind: event.kind, status: event.status, source: event.source },
            note: note(event),
        }];
    }).sort((a, b) => a.from.localeCompare(b.from));
}
