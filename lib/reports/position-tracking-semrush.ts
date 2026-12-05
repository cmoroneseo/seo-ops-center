import { buildCsv } from '../site-inventory/csv';

export const SEMRUSH_MAX_LOCATIONS = 10;
export const SEMRUSH_POSITION_PAGE_SIZE = 25;
export const SEMRUSH_POSITION_UNITS_PER_ROW = 10;
export const SEMRUSH_POSITION_MAX_OFFSET = 975;
export const SEMRUSH_HISTORY_DAYS = 180;

export interface SemrushPositionCampaign {
    id: string;
    title: string;
    engine: string | null;
    device: string | null;
    location: string | null;
    language: string | null;
    trackedTarget: string | null;
    /** Lets Semrush match the business in local pack results that list no URL. */
    businessName: string | null;
}

export interface SemrushPositionRow {
    keyword: string;
    priorPosition: number | null;
    priorLocalPack: boolean;
    localPack: boolean;
    volume: number | null;
    history: { date: string; position: number | null }[];
    position: number | null;
    movement: number | null;
    url: string | null;
}

export interface SemrushPositionLocation {
    campaign: SemrushPositionCampaign;
    total: number;
    truncated: boolean;
    rows: SemrushPositionRow[];
}

export type SemrushPositionResponse =
    | { state: 'not_configured' }
    | { state: 'campaigns'; campaigns: SemrushPositionCampaign[] }
    | { state: 'dates'; dates: string[] }
    | { state: 'positions'; priorDate: string; currentDate: string; locations: SemrushPositionLocation[] };

export function semrushPositionCsv(locations: SemrushPositionLocation[], client: string, priorDate: string, currentDate: string): string {
    return buildCsv(
        ['Client', 'Source', 'Target campaign', 'Tracked target', 'Engine', 'Channel', 'Device', 'Location',
            'Language', 'Prior snapshot date', 'Current snapshot date', 'Keyword', 'Prior position', 'Current position',
            'Position improvement', 'Ranking URL'],
        locations.flatMap(report => report.rows.map(row => [
            client, 'Semrush Position Tracking', report.campaign.title, report.campaign.trackedTarget,
            report.campaign.engine, 'Organic', report.campaign.device, report.campaign.location, report.campaign.language,
            priorDate, currentDate, row.keyword, row.priorPosition, row.position, row.movement, row.url,
        ])),
    );
}

export function semrushValidSnapshotDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const timestamp = Date.parse(value + 'T00:00:00.000Z');
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function semrushValidCampaignId(value: unknown): value is string {
    return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
}
