/**
 * Plain-English freshness note for Search Console data read in saved-only mode
 * (the owner redesign's campaign Overview and Results). Those views never ask
 * Google for data, so they must say how old the saved data is, or that there
 * is none yet. A missing day is never shown as zero.
 */

import { dateOffset } from '@/lib/gsc/history';
import { ptToday } from '@/lib/sync/months';
import { formatCampaignDay } from './sources';

export interface SavedSearchConsole {
    /** When the Search Console connection last synced, if recorded. */
    lastSyncedAt: string | null;
    /** Latest saved day of data in the window read. */
    latestDataDate: string | null;
    /** True when no day was saved in the window read. */
    empty: boolean;
}

export interface SavedSearchConsoleNote {
    tone: 'empty' | 'stale' | 'current';
    text: string;
}

export const NOTHING_REQUESTED = 'Nothing is requested from Google while you view this page.';
export const NO_SAVED_DATA = `No saved Search Console data yet. ${NOTHING_REQUESTED}`;

/** Google finalizes a day about three days late, so up to four days back is normal. */
const NORMAL_LAG_DAYS = 4;

function syncDay(value: string | null): string | null {
    if (!value) return null;
    const when = new Date(value);
    return Number.isNaN(when.getTime()) ? null : ptToday(when);
}

export function savedSearchConsoleNote(saved: SavedSearchConsole | undefined, today: string): SavedSearchConsoleNote | null {
    if (!saved) return null;
    if (saved.empty || !saved.latestDataDate) return { tone: 'empty', text: NO_SAVED_DATA };
    const synced = syncDay(saved.lastSyncedAt);
    const asOf = synced
        ? `Data as of last sync (${formatCampaignDay(synced)}).`
        : `Data as of the latest saved day (${formatCampaignDay(saved.latestDataDate)}).`;
    const stale = saved.latestDataDate < dateOffset(today, -NORMAL_LAG_DAYS);
    const latest = stale ? ` Latest saved day is ${formatCampaignDay(saved.latestDataDate)}; newer days are not saved yet.` : '';
    return { tone: stale ? 'stale' : 'current', text: `${asOf}${latest} ${NOTHING_REQUESTED}` };
}

/** Combines the per-window answers from the history reads into one note input. */
export function mergeSavedSearchConsole(parts: readonly (SavedSearchConsole | undefined)[]): SavedSearchConsole | undefined {
    const present = parts.filter((part): part is SavedSearchConsole => part != null);
    if (present.length === 0) return undefined;
    const dates = present.map(part => part.latestDataDate).filter((date): date is string => Boolean(date)).sort();
    const syncs = present.map(part => part.lastSyncedAt).filter((value): value is string => Boolean(value)).sort();
    return {
        lastSyncedAt: syncs.length ? syncs[syncs.length - 1] : null,
        latestDataDate: dates.length ? dates[dates.length - 1] : null,
        empty: present.every(part => part.empty),
    };
}
