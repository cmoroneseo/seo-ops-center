import type { SemrushPositionLocation } from './position-tracking-semrush';

export function buildSemrushReport({ clientName, site, priorDate, currentDate, locations }: {
    clientName: string;
    site: string;
    priorDate: string;
    currentDate: string;
    locations: readonly SemrushPositionLocation[];
}) {
    const slug = clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client';
    return {
        clientName,
        site,
        priorDate,
        currentDate,
        sections: locations.map(({ campaign, rows }) => ({
            id: campaign.id,
            label: campaign.location ?? campaign.title,
            rows: [...rows].sort((a, b) =>
                (a.position ?? Infinity) - (b.position ?? Infinity) || a.keyword.localeCompare(b.keyword, 'en-US')),
        })),
        fileName: `${slug}-rankings-${currentDate}`,
    };
}
