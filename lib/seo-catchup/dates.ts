import { safeHref } from '../links/safe-href';

const pacificDay = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit',
});

export function getTodayPT(now: Date = new Date()): string {
    return pacificDay.format(now);
}

export function isValidIsoDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isValidHttpUrl(value: unknown): value is string {
    return typeof value === 'string' && /^https?:\/\/[^/\\\s]/i.test(value)
        && !/[\s\\]/.test(value) && safeHref(value) !== null;
}

export function isBackdatedEffectiveDate(effectiveDate: string, todayPT: string): boolean {
    return effectiveDate < todayPT;
}
