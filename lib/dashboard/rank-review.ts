import { parseCsv } from '../sheet-import/csv';
import {
    semrushPositionCsv,
    semrushValidSnapshotDate,
    type SemrushPositionResponse,
} from '../reports/position-tracking-semrush';
import { csvCell } from '../site-inventory/csv';
import type { WorkDraft } from './workflow';

export type Positions = Extract<SemrushPositionResponse, { state: 'positions' }>;
export type CheckedRank = {
    campaign: string;
    target: string;
    engine: string;
    device: string;
    location: string;
    language: string;
    keyword: string;
    before: number | null;
    now: number | null;
    url: string;
};
export type Review = {
    priorDate: string;
    currentDate: string;
    rows: CheckedRank[];
    source: 'CSV' | 'Semrush';
    partial: boolean;
};
export const rankModes = ['All', 'Lost top 10', 'Within reach', 'Top 10', 'No current rank'] as const;
export type RankMode = (typeof rankModes)[number];

export function matchesRank(row: CheckedRank, mode: RankMode) {
    const { before, now } = row;
    switch (mode) {
        case 'Lost top 10':
            return before !== null && before <= 10 && now !== null && now > 10;
        case 'Within reach':
            return now !== null && now >= 11 && now <= 20;
        case 'Top 10':
            return now !== null && now <= 10;
        case 'No current rank':
            return now === null;
        case 'All':
            return true;
    }
}

export function fromPositions(data: Positions): Review {
    return {
        priorDate: data.priorDate,
        currentDate: data.currentDate,
        source: 'Semrush',
        partial: data.locations.some((l) => l.truncated),
        rows: data.locations.flatMap(({ campaign: c, rows }) =>
            rows.map((r) => ({
                campaign: c.title,
                target: c.trackedTarget ?? '',
                engine: c.engine ?? '',
                device: c.device ?? '',
                location: c.location ?? '',
                language: c.language ?? '',
                keyword: r.keyword,
                before: r.priorPosition,
                now: r.position,
                url: r.url ?? '',
            })),
        ),
    };
}

function position(value: string) {
    if (!value) return null;
    if (!/^[1-9]\d{0,4}$/.test(value)) throw Error('Positions must be positive whole numbers or blank.');
    return Number(value);
}
export function rankKey(row: CheckedRank) {
    return JSON.stringify(
        [row.campaign, row.target, row.engine, row.device, row.location, row.language, row.keyword].map((s) =>
            s.trim().replace(/\s+/g, ' ').toLowerCase(),
        ),
    );
}

export function readRankingCsv(text: string, clientName: string): Review {
    const [header, ...lines] = parseCsv(text);
    const [expected] = parseCsv(semrushPositionCsv([], clientName, '', ''));
    if (!header || header.length !== expected.length || expected.some((h, i) => h !== header[i]))
        throw Error('Choose the Keyword rankings CSV exported from SEO Ops.');
    if (!lines.length || lines.length > 10000) throw Error('Choose a CSV with 1 to 10,000 ranking rows.');
    const [priorDate, currentDate] = lines[0].slice(9, 11);
    if (
        !semrushValidSnapshotDate(priorDate) ||
        !semrushValidSnapshotDate(currentDate) ||
        priorDate >= currentDate
    )
        throw Error('Choose a report with two valid check dates in chronological order.');
    const [client] = parseCsv(csvCell(clientName))[0];
    const seen = new Set<string>();
    const rows = lines.map((cells, i) => {
        if (
            cells.length !== header.length ||
            cells[1] !== 'Semrush Position Tracking' ||
            cells[5] !== 'Organic' ||
            cells.some((v) => v.length > 2048 || /[\u0000-\u0008]/.test(v))
        )
            throw Error('Invalid ranking data on row ' + (i + 2) + '.');
        if (cells[0] !== client)
            throw Error('This export does not match the selected client. Check the workspace and try again.');
        if (cells[9] !== priorDate || cells[10] !== currentDate)
            throw Error('Use one pair of check dates per file.');
        if (!cells[11].trim() || !cells[2].trim()) throw Error('Every row needs a keyword and campaign.');
        const row = {
            campaign: cells[2],
            target: cells[3],
            engine: cells[4],
            device: cells[6],
            location: cells[7],
            language: cells[8],
            keyword: cells[11],
            before: position(cells[12]),
            now: position(cells[13]),
            url: cells[15],
        };
        const key = rankKey(row);
        if (seen.has(key))
            throw Error('Duplicate keyword in the same campaign and location on row ' + (i + 2) + '.');
        seen.add(key);
        return row;
    });
    return { priorDate, currentDate, source: 'CSV', partial: false, rows };
}

export async function rankTag(row: CheckedRank) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rankKey(row)));
    return (
        'semrush-' +
        Array.from(new Uint8Array(digest).slice(0, 16), (v) => v.toString(16).padStart(2, '0')).join('')
    );
}
export function rankText(n: number | null) {
    return n === null ? 'No recorded position' : '#' + n;
}
export function rankingDraft(clientId: string, review: Review, row: CheckedRank, tag: string): WorkDraft {
    const action = matchesRank(row, 'Lost top 10')
        ? 'Recover top 10 position'
        : matchesRank(row, 'Within reach')
          ? 'Review top 10 opportunity'
          : 'Review ranking';
    return {
        clientId,
        category: 'strategy',
        tags: [tag],
        title: action + ' for “' + row.keyword.slice(0, 120) + '”',
        description: [
            'Semrush Position Tracking' + (review.source === 'CSV' ? ' · Imported CSV' : ''),
            [row.campaign, row.target, row.location, row.device, row.engine, row.language]
                .filter(Boolean)
                .join(' · '),
            row.keyword,
            review.priorDate +
                ' · ' +
                rankText(row.before) +
                ' → ' +
                review.currentDate +
                ' · ' +
                rankText(row.now),
            row.url && 'Ranking URL · ' + row.url,
            'Check the ranking page and search intent against the campaign goal. Compare the next saved check before closing this task.',
        ]
            .filter(Boolean)
            .join('\n'),
    };
}

export const positionBands = ['1–3', '4–10', '11–20', '21+', 'No position'];
export function rankDistribution(rows: CheckedRank[], field: 'before' | 'now') {
    const totals = positionBands.map(() => 0);
    for (const row of rows) {
        const pos = row[field];
        totals[pos === null ? 4 : pos <= 3 ? 0 : pos <= 10 ? 1 : pos <= 20 ? 2 : 3]++;
    }
    return totals;
}
