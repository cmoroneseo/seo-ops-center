import type { SearchEvent } from './model.ts';

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function day(iso: string, withYear: boolean): string {
    return (withYear ? DAY_YEAR : DAY).format(new Date(iso));
}

/** "Nov 10 – 24, 2026", "Since Dec 15, 2026", or "Not started yet". Dates are calendar days (UTC). */
export function eventDates(event: Pick<SearchEvent, 'startedAt' | 'endedAt'>): string {
    if (!event.startedAt) return 'Not started yet';
    if (!event.endedAt) return `Since ${day(event.startedAt, true)}`;
    const start = event.startedAt.slice(0, 10);
    const end = event.endedAt.slice(0, 10);
    if (start === end) return day(event.startedAt, true);
    if (start.slice(0, 7) === end.slice(0, 7)) return `${day(event.startedAt, false)} – ${Number(end.slice(8, 10))}, ${end.slice(0, 4)}`;
    const sameYear = start.slice(0, 4) === end.slice(0, 4);
    return `${day(event.startedAt, !sameYear)} – ${day(event.endedAt, true)}`;
}

/** "Nov 9, 2026" */
export function eventDay(iso: string): string {
    return day(iso, true);
}

/** YYYY-MM-DD for a date input. */
export function dateInputValue(iso: string | null): string {
    return iso ? iso.slice(0, 10) : '';
}
