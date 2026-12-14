import type { SearchEventKind, SearchEventStatus } from './model.ts';

/**
 * Google Search Status Dashboard ingest.
 *
 * incidents.json is the primary source: undocumented but stable, and it keeps
 * every update of an incident. The Atom feed is the documented source and the
 * fallback; it only carries recent updates, so it can only move an incident
 * forward (see parseGoogleStatusAtom).
 *
 * There is no "announced / rolling out / complete" field. Google sets begin to
 * the day it preannounces an update, so begin is not the rollout start. The
 * start is the time of the "Released ..." update. Unknown text stays announced
 * (the safe side): an announced event is never shown as a cause.
 */

export const GOOGLE_STATUS_ORIGIN = 'https://status.search.google.com';
export const GOOGLE_STATUS_JSON_URL = `${GOOGLE_STATUS_ORIGIN}/incidents.json`;
export const GOOGLE_STATUS_ATOM_URL = `${GOOGLE_STATUS_ORIGIN}/feed.atom`;

/** What the ingest writes for one Google incident. */
export interface GoogleEventRow {
    externalId: string;
    kind: SearchEventKind;
    title: string;
    status: SearchEventStatus;
    announcedAt: string | null;
    startedAt: string | null;
    endedAt: string | null;
    sourceUrl: string;
}

interface IncidentUpdate {
    when: string;
    text: string;
    status: string;
}

interface Incident {
    id: string;
    begin: string;
    end: string | null;
    external_desc: string;
    service_name: string;
    updates: IncidentUpdate[];
    most_recent_update: IncidentUpdate | null;
    uri: string;
}

const RELEASED = /^\s*(released|began rolling out|started rolling out)\b|\brollout (has )?(started|begun)\b/i;
const PREANNOUNCED = /^\s*(preannounced|pre-announced|announced)\b/i;
const COMPLETE = /\brollout was complete\b/i;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isoOrNull(value: unknown): string | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function readUpdate(value: unknown): IncidentUpdate | null {
    if (!isRecord(value)) return null;
    const when = isoOrNull(value.when);
    if (!when || typeof value.text !== 'string') return null;
    return { when, text: value.text, status: typeof value.status === 'string' ? value.status : '' };
}

function readIncident(value: unknown): Incident | null {
    if (!isRecord(value)) return null;
    const { id, external_desc, service_name, uri } = value;
    const begin = isoOrNull(value.begin);
    if (typeof id !== 'string' || !id || typeof external_desc !== 'string' || !external_desc.trim()
        || typeof service_name !== 'string' || typeof uri !== 'string' || !begin || !Array.isArray(value.updates)) {
        return null;
    }
    const updates = value.updates.map(readUpdate);
    if (updates.some(update => update === null)) return null;
    return {
        id,
        begin,
        end: isoOrNull(value.end),
        external_desc: external_desc.trim(),
        service_name,
        updates: updates as IncidentUpdate[],
        most_recent_update: readUpdate(value.most_recent_update),
        uri,
    };
}

export function googleEventKind(serviceName: string, title: string): SearchEventKind {
    if (!/^ranking$/i.test(serviceName.trim())) return 'search_outage';
    // Discover updates change Discover, not Search results, so they are not core updates here.
    if (/discover/i.test(title)) return 'other_ranking_update';
    if (/core update/i.test(title)) return 'core_update';
    if (/spam update/i.test(title)) return 'spam_update';
    return 'other_ranking_update';
}

/** Derives status and the real start from an incident's updates. */
export function deriveIncidentTimeline(incident: Pick<Incident, 'begin' | 'end' | 'updates' | 'most_recent_update' | 'service_name'>): {
    status: SearchEventStatus;
    startedAt: string | null;
    endedAt: string | null;
} {
    const chronological = [...incident.updates].sort((a, b) => a.when.localeCompare(b.when));
    const released = chronological.find(update => RELEASED.test(update.text));
    const preannounced = chronological.some(update => PREANNOUNCED.test(update.text));
    const complete = incident.end !== null
        || incident.most_recent_update?.status === 'AVAILABLE'
        || chronological.some(update => COMPLETE.test(update.text));
    const outage = !/^ranking$/i.test(incident.service_name.trim());
    // Outages start when Google says they began. Updates start at "Released".
    const startedAt = released?.when ?? (outage || (complete && !preannounced) ? incident.begin : null);
    if (complete) {
        const endedAt = incident.end ?? incident.most_recent_update?.when ?? null;
        return startedAt ? { status: 'complete', startedAt, endedAt } : { status: 'announced', startedAt: null, endedAt: null };
    }
    if (startedAt) return { status: 'rolling_out', startedAt, endedAt: null };
    return { status: 'announced', startedAt: null, endedAt: null };
}

/** Parses incidents.json. Returns null when the payload is not the shape we expect. */
export function parseGoogleStatusIncidents(payload: unknown): GoogleEventRow[] | null {
    if (!Array.isArray(payload)) return null;
    const incidents = payload.map(readIncident);
    if (incidents.some(incident => incident === null)) return null;
    return (incidents as Incident[]).map(incident => {
        const timeline = deriveIncidentTimeline(incident);
        return {
            externalId: incident.id,
            kind: googleEventKind(incident.service_name, incident.external_desc),
            title: incident.external_desc,
            status: timeline.status,
            announcedAt: incident.begin,
            startedAt: timeline.startedAt,
            endedAt: timeline.endedAt,
            sourceUrl: `${GOOGLE_STATUS_ORIGIN}/${incident.uri.replace(/^\//, '')}`,
        };
    });
}

/**
 * What the Atom feed can say about one incident: its newest update only.
 * "start" carries a Released update's time; "complete" carries the end time.
 * The store inserts or updates "start" and "announce" rows, and only updates
 * existing rows for "complete", because the feed does not say when a finished
 * update started.
 */
export type AtomIncidentChange =
    | { change: 'announce'; row: GoogleEventRow }
    | { change: 'start'; row: GoogleEventRow }
    | { change: 'complete'; externalId: string; endedAt: string };

function decodeXml(value: string): string {
    return value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function tag(entry: string, name: string): string | null {
    const match = entry.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
    return match ? decodeXml(match[1]).trim() : null;
}

/** Parses feed.atom. Returns null when it is not an Atom feed. */
export function parseGoogleStatusAtom(xml: string): AtomIncidentChange[] | null {
    if (!/<feed\b[^>]*xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/i.test(xml)) return null;
    const newest = new Map<string, { updated: string; title: string; text: string; href: string; resolved: boolean; affected: string }>();
    for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)) {
        const href = entry.match(/<link\b[^>]*href="([^"]+\/incidents\/([A-Za-z0-9_-]+))"/i);
        const updated = isoOrNull(tag(entry, 'updated'));
        const rawTitle = tag(entry, 'title');
        if (!href || !updated || !rawTitle) continue;
        const summary = tag(entry, 'summary') ?? '';
        // Only matched against plain-text patterns below; never rendered.
        const text = (summary.match(/status-update-text[^>]*>\s*<p>([\s\S]*?)<\/p>/i)?.[1] ?? '').trim();
        const affected = summary.match(/Affected products:\s*([^<]+)/i)?.[1]?.trim() ?? 'Ranking';
        const externalId = href[2];
        const previous = newest.get(externalId);
        if (previous && previous.updated >= updated) continue;
        newest.set(externalId, {
            updated,
            title: rawTitle.replace(/^[A-Z ]+:\s*/, '').trim(),
            text,
            href: href[1],
            resolved: /^RESOLVED:/i.test(rawTitle) || /ended at/i.test(summary),
            affected,
        });
    }
    return [...newest.entries()].map(([externalId, entry]): AtomIncidentChange => {
        if (entry.resolved || COMPLETE.test(entry.text)) return { change: 'complete', externalId, endedAt: entry.updated };
        const row: GoogleEventRow = {
            externalId,
            kind: googleEventKind(entry.affected, entry.title),
            title: entry.title,
            status: 'announced',
            announcedAt: entry.updated,
            startedAt: null,
            endedAt: null,
            sourceUrl: entry.href,
        };
        if (RELEASED.test(entry.text)) return { change: 'start', row: { ...row, status: 'rolling_out', startedAt: entry.updated, announcedAt: null } };
        return { change: 'announce', row };
    });
}

export type GoogleStatusFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type GoogleStatusResult =
    | { ok: true; source: 'json'; rows: GoogleEventRow[] }
    | { ok: true; source: 'atom'; changes: AtomIncidentChange[] }
    | { ok: false; error: string };

async function readJson(fetcher: GoogleStatusFetch): Promise<GoogleEventRow[] | null> {
    try {
        const response = await fetcher(GOOGLE_STATUS_JSON_URL, { headers: { accept: 'application/json' }, cache: 'no-store' });
        if (!response.ok) return null;
        return parseGoogleStatusIncidents(await response.json());
    } catch {
        return null;
    }
}

async function readAtom(fetcher: GoogleStatusFetch): Promise<AtomIncidentChange[] | null> {
    try {
        const response = await fetcher(GOOGLE_STATUS_ATOM_URL, { headers: { accept: 'application/atom+xml' }, cache: 'no-store' });
        if (!response.ok) return null;
        return parseGoogleStatusAtom(await response.text());
    } catch {
        return null;
    }
}

/** JSON first; the Atom feed when JSON is down or changed shape. */
export async function fetchGoogleStatus(fetcher: GoogleStatusFetch = fetch): Promise<GoogleStatusResult> {
    const rows = await readJson(fetcher);
    if (rows) return { ok: true, source: 'json', rows };
    const changes = await readAtom(fetcher);
    if (changes) return { ok: true, source: 'atom', changes };
    return { ok: false, error: 'Google Search Status Dashboard could not be read.' };
}
