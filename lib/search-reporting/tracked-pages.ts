/**
 * Pure helpers for agency-wide tracked pages: client domain matching,
 * measurement windows, and Before vs After totals.
 */

import { dateOffset } from '@/lib/gsc/history';
import { normalizeResultUrl } from '@/lib/search-reporting/result-url';

export const MEASUREMENT_WINDOWS = [14, 30, 60, 90] as const;
export const CALENDAR_WINDOWS = [7, 14, 28, 30, 60, 90] as const;
export const TRACKING_MODES = ['launch', 'optimization'] as const;
export const PAGE_TYPES = [
    'Service page',
    'City page',
    'Category page',
    'Hub page',
    'Product page',
    'Landing page',
    'Blog post',
    'Other',
] as const;
export const PRE_WINDOW_DAYS = 90;

export type TrackingMode = (typeof TRACKING_MODES)[number];
export type PageType = (typeof PAGE_TYPES)[number];
export type MeasurementWindow = (typeof MEASUREMENT_WINDOWS)[number];

export interface TrackedDailyRow {
    date: string;
    clicks: number;
    impressions: number;
    position: number | null;
}

export interface WindowTotals {
    clicks: number | null;
    impressions: number | null;
    position: number | null;
    presentDays: number;
    expectedDays: number;
    complete: boolean;
}

export interface BeforeAfterWindows {
    preStart: string;
    preEnd: string;
    postStart: string;
    postEnd: string;
}

export interface MetricLift {
    pre: number | null;
    post: number | null;
    delta: number | null;
    lift: number | null;
    label: string;
}

export interface PositionChange {
    pre: number | null;
    post: number | null;
    delta: number | null;
    label: string;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDay(value: string | null | undefined): value is string {
    return typeof value === 'string' && ISO_DAY.test(value);
}

export function isTrackingMode(value: unknown): value is TrackingMode {
    return value === 'launch' || value === 'optimization';
}

export function isPageType(value: unknown): value is PageType {
    return typeof value === 'string' && (PAGE_TYPES as readonly string[]).includes(value);
}

export function isMeasurementWindow(value: unknown): value is MeasurementWindow {
    return typeof value === 'number' && (MEASUREMENT_WINDOWS as readonly number[]).includes(value);
}

/** Host identity for a client domain, GSC URL-prefix property, or sc-domain property. */
export function normalizeClientDomain(raw: string | null | undefined): string | null {
    if (!raw?.trim()) return null;
    const trimmed = raw.trim();
    if (/^sc-domain:/i.test(trimmed)) {
        const host = trimmed.slice('sc-domain:'.length).trim().toLowerCase().replace(/^www\./, '').replace(/\/+$/, '');
        if (!host || host.includes('/') || host.includes(' ') || !host.includes('.')) return null;
        return host;
    }
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const key = normalizeResultUrl(withScheme);
    return key ? key.split('/')[0] ?? null : null;
}

export function resolveClientDomain(
    clientDomain: string | null | undefined,
    gscSiteUrl: string | null | undefined,
): string | null {
    return normalizeClientDomain(clientDomain) ?? normalizeClientDomain(gscSiteUrl);
}

export function normalizeTrackedUrl(raw: string | null | undefined): string | null {
    if (!raw?.trim()) return null;
    const trimmed = raw.trim();
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return normalizeResultUrl(withScheme);
}

export function pageKeyHost(pageKey: string | null | undefined): string | null {
    if (!pageKey?.trim()) return null;
    const host = pageKey.trim().split('/')[0]?.toLowerCase() ?? '';
    return host || null;
}

/** Accepted page keys stay on the client's normalized host. Other subdomains are a different host. */
export function pageKeyOnDomain(pageKey: string | null | undefined, domain: string | null | undefined): boolean {
    const host = pageKeyHost(pageKey);
    const expected = domain?.trim().toLowerCase() ?? '';
    return Boolean(host && expected && host === expected);
}

export function eachDate(start: string, end: string): string[] {
    if (!isIsoDay(start) || !isIsoDay(end) || start > end) return [];
    const dates: string[] = [];
    for (let date = start; date <= end; date = dateOffset(date, 1)) dates.push(date);
    return dates;
}

export function beforeAfterWindows(eventDate: string, days: number): BeforeAfterWindows | null {
    if (!isIsoDay(eventDate) || !Number.isInteger(days) || days < 1) return null;
    return {
        preStart: dateOffset(eventDate, -days),
        preEnd: dateOffset(eventDate, -1),
        postStart: eventDate,
        postEnd: dateOffset(eventDate, days - 1),
    };
}

export function launchWindow(eventDate: string, days: number): { start: string; end: string } | null {
    if (!isIsoDay(eventDate) || !Number.isInteger(days) || days < 1) return null;
    return { start: eventDate, end: dateOffset(eventDate, days - 1) };
}

export function historySpan(today: string, eventDates: readonly (string | null | undefined)[]): { start: string; end: string } {
    const end = today.slice(0, 10);
    let start = dateOffset(end, -(PRE_WINDOW_DAYS - 1));
    for (const eventDate of eventDates) {
        if (!isIsoDay(eventDate)) continue;
        const preStart = dateOffset(eventDate, -PRE_WINDOW_DAYS);
        if (preStart < start) start = preStart;
    }
    return { start, end };
}

export function mergeDailyMetrics(
    rows: readonly { clicks: number; impressions: number; position: number }[],
): { clicks: number; impressions: number; position: number | null } {
    let clicks = 0;
    let impressions = 0;
    let weighted = 0;
    for (const row of rows) {
        clicks += row.clicks;
        impressions += row.impressions;
        weighted += row.position * row.impressions;
    }
    return {
        clicks,
        impressions,
        position: impressions > 0 ? weighted / impressions : null,
    };
}

export function windowTotals(
    daily: ReadonlyMap<string, TrackedDailyRow> | Record<string, TrackedDailyRow>,
    dates: readonly string[],
): WindowTotals {
    const lookup = daily instanceof Map ? daily : new Map(Object.entries(daily));
    const present = dates.flatMap(date => {
        const row = lookup.get(date);
        return row ? [row] : [];
    });
    if (present.length === 0) {
        return {
            clicks: null,
            impressions: null,
            position: null,
            presentDays: 0,
            expectedDays: dates.length,
            complete: false,
        };
    }
    const merged = mergeDailyMetrics(present.map(row => ({
        clicks: row.clicks,
        impressions: row.impressions,
        position: row.position ?? 0,
    })));
    const impressions = present.reduce((sum, row) => sum + row.impressions, 0);
    return {
        clicks: merged.clicks,
        impressions: merged.impressions,
        position: impressions > 0 ? merged.position : null,
        presentDays: present.length,
        expectedDays: dates.length,
        complete: present.length === dates.length,
    };
}

export function coverageLabel(presentDays: number, expectedDays: number): string {
    return `${presentDays} of ${expectedDays} days`;
}

export function metricLift(pre: number | null, post: number | null): MetricLift {
    if (pre == null || post == null) {
        return { pre, post, delta: null, lift: null, label: '—' };
    }
    const delta = post - pre;
    if (pre === 0) {
        return { pre, post, delta, lift: null, label: post === 0 ? '—' : 'New' };
    }
    const lift = (delta / pre) * 100;
    const rounded = Math.round(lift);
    return {
        pre,
        post,
        delta,
        lift,
        label: `${rounded > 0 ? '+' : ''}${rounded}%`,
    };
}

/** Positive delta means the average position improved (moved closer to 1). */
export function positionChange(pre: number | null, post: number | null): PositionChange {
    if (pre == null || post == null) return { pre, post, delta: null, label: '—' };
    const delta = pre - post;
    const rounded = Math.round(delta * 10) / 10;
    if (rounded === 0) return { pre, post, delta, label: '0.0' };
    return {
        pre,
        post,
        delta,
        label: rounded > 0 ? `+${rounded.toFixed(1)} better` : `${rounded.toFixed(1)} worse`,
    };
}

export function dayOffset(eventDate: string, date: string): number | null {
    if (!isIsoDay(eventDate) || !isIsoDay(date)) return null;
    const start = Date.parse(`${eventDate}T12:00:00Z`);
    const current = Date.parse(`${date}T12:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(current)) return null;
    return Math.round((current - start) / 86_400_000);
}

export function comparisonOffsets(days: number): number[] {
    if (!Number.isInteger(days) || days < 1) return [];
    return Array.from({ length: days * 2 }, (_, index) => index - days);
}
