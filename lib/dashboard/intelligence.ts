import type { TopicalMapRecord } from '../types';
import { displayedProductionStatus } from '../topical-map/production';

export type Rank = { keyword: string; position: number | null; volume?: number | null };
export type Snapshot = { domain: string; keywords: Rank[] };
export type Observation = { date: string; source: string; query: string; value: number };
export type Mode = 'rank' | 'mention';

export function domainName(raw: string) {
    const host = raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .split(/[/?#]/)[0]
        .replace(/^www\./, '')
        .replace(/\.$/, '');
    return host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
        ? host
        : '';
}
export const normalize = (q: string) => q.trim().toLowerCase().replace(/\s+/g, ' ');

export function compareRanks(site: Snapshot, rival: Snapshot) {
    function index(rows: Rank[]) {
        const result = new Map<string, Rank>();
        for (const row of rows) {
            const key = normalize(row.keyword);
            if (!key) continue;
            const position = Number.isInteger(row.position) && Number(row.position) > 0 ? row.position : null;
            const current = result.get(key);
            if (!current || (position ?? Infinity) < (current.position ?? Infinity))
                result.set(key, { ...row, position });
        }
        return result;
    }
    const own = index(site.keywords),
        other = index(rival.keywords);
    const shared = [...own.keys()].filter((k) => other.has(k)).length;
    const rows = [...other.entries()]
        .map(([key, r]) => ({ ...r, own: own.get(key)?.position ?? null, shared: own.has(key) }))
        .sort(
            (a, b) =>
                (b.volume ?? -1) - (a.volume ?? -1) || (a.position ?? Infinity) - (b.position ?? Infinity),
        );
    return { shared, own: own.size, other: other.size, rows };
}

// Pasted spreadsheet observations remain local to this mounted view. Require explicit negatives.
export function observations(text: string, mode: Mode) {
    if (text.length > 500000) throw Error('Use a smaller selection (up to 500 KB).');
    const lines = text.trim().split(/\r?\n/);
    if (lines.length > 2500) throw Error('Paste up to 2,500 rows.');
    const seen = new Set<string>();
    return lines.map((line, i): Observation => {
        const cells = line.split('\t').map((v) => v.trim());
        const [date, label, query, raw] = cells;
        const source = mode === 'rank' ? domainName(label || '') : label;
        const value =
            mode === 'rank'
                ? Number(raw)
                : raw?.toLowerCase() === 'yes'
                  ? 1
                  : raw?.toLowerCase() === 'no'
                    ? 0
                    : NaN;
        const error = 'Row ' + (i + 1) + ': ';
        if (cells.length !== 4 || !source || !query || !raw)
            throw Error(error + 'check all four tab-separated fields.');
        if (
            !/^\d{4}-\d\d-\d\d$/.test(date) ||
            !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date
        )
            throw Error(error + 'use a valid YYYY-MM-DD date.');
        if (!Number.isSafeInteger(value) || (mode === 'rank' && value < 1))
            throw Error(error + (mode === 'rank' ? 'enter a positive rank.' : 'enter yes or no.'));
        const key = JSON.stringify([date, normalize(source), normalize(query)]);
        if (seen.has(key)) throw Error(error + 'duplicate observation for this date, source and query.');
        seen.add(key);
        return { date, source, query, value };
    });
}

export function summarize(rows: Observation[], mode: Mode) {
    const groups = new Map<string, { name: string; dates: Map<string, { hits: number; total: number }> }>();
    for (const row of rows) {
        const key = normalize(row.source);
        const group = groups.get(key) ?? {
            name: row.source,
            dates: new Map<string, { hits: number; total: number }>(),
        };
        const count = group.dates.get(row.date) ?? { hits: 0, total: 0 };
        count.total++;
        if (mode === 'rank' ? row.value <= 10 : row.value === 1) count.hits++;
        group.dates.set(row.date, count);
        groups.set(key, group);
    }
    return [...groups.values()].map((g) => ({
        name: g.name,
        points: [...g.dates]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, c]) => ({ ...c, date, value: (100 * c.hits) / c.total })),
    }));
}

export function needsBrief(record: TopicalMapRecord) {
    if (record.status === 'declined') return false;
    const status = displayedProductionStatus(record);
    return (
        (status === 'approved' || status === 'writing') &&
        Boolean(record.targetQuery?.trim()) &&
        !record.draftUrl &&
        !record.liveUrl &&
        !record.answerBrief?.headings?.length
    );
}
