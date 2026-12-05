import { safeReportUrl } from './position-tracking';
import type { SemrushPositionLocation, SemrushPositionRow } from './position-tracking-semrush';

// Semrush counts a keyword with no ranking as position 100 in its average.
export const NOT_RANKING_POSITION = 100;

export function summarizeKeywords(rows: readonly SemrushPositionRow[]) {
    let improved = 0;
    let declined = 0;
    let unchanged = 0;
    let notRanked = 0;
    let positionSum = 0;
    let top3 = 0;
    let top10 = 0;
    for (const { movement, position } of rows) {
        if (movement != null) {
            if (movement > 0) improved++;
            else if (movement < 0) declined++;
            else if (movement === 0) unchanged++;
        }
        positionSum += position ?? NOT_RANKING_POSITION;
        if (position == null) {
            notRanked++;
            continue;
        }
        if (position <= 3) top3++;
        if (position <= 10) top10++;
    }
    return {
        keywords: rows.length, improved, declined, unchanged, notRanked,
        averagePosition: rows.length ? Math.round(positionSum * 100 / rows.length) / 100 : null,
        top3, top10,
    };
}

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

function titleCase(value: string) {
    return value.replaceAll('_', ' ').toLowerCase().replace(/(^|[\s,-])(\p{L})/gu,
        (_, separator: string, initial: string) => separator + initial.toUpperCase());
}

export function buildSemrushReport({ clientName, site, priorDate, currentDate, locations }: {
    clientName: string;
    site: string;
    priorDate: string;
    currentDate: string;
    locations: readonly SemrushPositionLocation[];
}) {
    const slug = clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client';
    return {
        title: 'Keyword Rankings',
        clientName,
        site,
        rangeLabel: `${dateFormat.format(new Date(priorDate))} – ${dateFormat.format(new Date(currentDate))}`,
        overall: summarizeKeywords(locations.flatMap(location => location.rows)),
        sections: locations.map(({ campaign, rows }) => ({
            label: [campaign.location ?? campaign.title, campaign.device ?? 'Not stated', campaign.engine ?? 'Not stated']
                .map(titleCase).join(' · '),
            summary: summarizeKeywords(rows),
            rows: [...rows].sort((a, b) =>
                (a.position ?? Infinity) - (b.position ?? Infinity) || a.keyword.localeCompare(b.keyword, 'en-US')),
        })),
        fileName: `${slug}-rankings-${currentDate}`,
    };
}

export function shortPath(value: string | null): string | null {
    const safe = safeReportUrl(value);
    if (!safe) return null;
    const url = new URL(safe);
    return url.pathname + url.search;
}
