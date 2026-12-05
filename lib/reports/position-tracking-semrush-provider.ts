import semrushGet, { SemrushRequestError, type SemrushRequestErrorKind } from '../semrush/request';
import { safeReportUrl } from './position-tracking';
import {
    SEMRUSH_POSITION_PAGE_SIZE,
    semrushValidCampaignId,
    semrushValidSnapshotDate,
    type SemrushPositionCampaign,
    type SemrushPositionRow,
} from './position-tracking-semrush';

const PROJECTS_API = 'https://api.semrush.com/apis/v4/projects/v1/projects';
const CAMPAIGNS_API = 'https://api.semrush.com/apis/v4/position-tracking/v1/seo/campaigns';

export interface SemrushProjectConfig {
    apiKey: string;
    projectId: string;
}

type Fetch = typeof fetch;
const asRecord = (value: unknown): Record<string, unknown> | null =>
    value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const label = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;

export class SemrushPositionProviderError extends Error {
    constructor(readonly status: number, readonly kind?: SemrushRequestErrorKind) {
        super('Semrush Position Tracking request did not return a usable result.');
    }
}

async function providerGet(apiKey: string, url: string, params: URLSearchParams, request: Fetch) {
    const data = await semrushGet(`${url}?${params}`, apiKey, request).catch((error: unknown) => {
        if (error instanceof SemrushRequestError) throw new SemrushPositionProviderError(error.status, error.kind);
        throw error;
    });
    const envelope = asRecord(data);
    const meta = asRecord(envelope?.meta);
    if (!meta || meta.success !== true || meta.status_code !== 200) throw new SemrushPositionProviderError(502);
    return { meta, data: envelope?.data };
}

export interface SemrushProject {
    id: string;
    name: string;
    domain: string;
    hasPositionTracking: boolean;
}

export async function listSemrushProjects(apiKey: string, request: Fetch = fetch): Promise<SemrushProject[]> {
    const params = new URLSearchParams({ scope: 'ALL', limit: '1000', offset: '0' });
    const { data } = await providerGet(apiKey, PROJECTS_API, params, request);
    if (!Array.isArray(data)) throw new SemrushPositionProviderError(502);
    const projects: SemrushProject[] = [];
    for (const item of data) {
        const row = asRecord(item);
        if (!row) continue;
        const value = row.project_id;
        const id = typeof value === 'string' ? value : Number.isSafeInteger(value) ? String(value) : '';
        if (!/^[1-9]\d{0,15}$/.test(id)) continue;
        const domain = label(row.domain) ?? '';
        projects.push({
            id,
            name: label(row.project_name) ?? (domain || id),
            domain,
            hasPositionTracking: Array.isArray(row.tools)
                && row.tools.some(tool => tool === 'position_tracking' || asRecord(tool)?.name === 'position_tracking'),
        });
    }
    return projects.sort((a, b) =>
        Number(b.hasPositionTracking) - Number(a.hasPositionTracking) || a.name.localeCompare(b.name, 'en-US'));
}

export async function getSemrushCampaigns(config: SemrushProjectConfig, request: Fetch = fetch): Promise<SemrushPositionCampaign[]> {
    // Omitting the project filter would expose the account-wide campaign list.
    if (!/^[1-9]\d{0,15}$/.test(config.projectId)) throw new SemrushPositionProviderError(400);
    const { data } = await providerGet(config.apiKey, CAMPAIGNS_API, new URLSearchParams({ project_id: config.projectId }), request);
    const campaigns = asRecord(data)?.campaigns;
    if (!Array.isArray(campaigns)) throw new SemrushPositionProviderError(502);
    const mapped = new Map<string, SemrushPositionCampaign>();
    for (const item of campaigns) {
        const row = asRecord(item);
        if (!row || !semrushValidCampaignId(row.campaign_id) || (row.project_id != null && String(row.project_id) !== config.projectId)) continue;
        mapped.set(row.campaign_id, {
            id: row.campaign_id,
            title: label(row.title) ?? label(row.tracking_url) ?? 'Position Tracking target',
            engine: label(row.engine),
            device: label(row.device),
            location: label(asRecord(row.location)?.name),
            language: label(row.language),
            trackedTarget: label(row.tracking_url),
            businessName: label(row.business_name),
        });
    }
    if (campaigns.length > 0 && mapped.size === 0) throw new SemrushPositionProviderError(502);
    return [...mapped.values()];
}

export async function getSemrushDates(config: SemrushProjectConfig, campaignId: string, prior: string, current: string, request: Fetch = fetch): Promise<string[]> {
    if (!semrushValidCampaignId(campaignId)) throw new SemrushPositionProviderError(400);
    const { data, meta } = await providerGet(config.apiKey, `${CAMPAIGNS_API}/${encodeURIComponent(campaignId)}/tracking-points`,
        new URLSearchParams({ date_from: prior, date_to: current }), request);
    const points = asRecord(data)?.tracking_points;
    if (meta.campaign_id !== campaignId || !Array.isArray(points)) throw new SemrushPositionProviderError(502);
    return [...new Set(points.map(point => asRecord(point)?.date)
        .filter(semrushValidSnapshotDate).filter(date => date >= prior && date <= current))].sort().reverse();
}

/** Extended is 10 units per keyword and includes per-date positions without inferring previous rank from delta. */
export async function getSemrushPositionPage(config: SemrushProjectConfig, input: {
    campaignId: string; priorDate: string; currentDate: string; offset: number; businessName?: string | null;
}, request: Fetch = fetch): Promise<{ rows: SemrushPositionRow[]; total: number; consumedRows: number }> {
    const { campaignId, priorDate, currentDate, offset, businessName } = input;
    if (!semrushValidCampaignId(campaignId)) throw new SemrushPositionProviderError(400);
    const params = new URLSearchParams({
        channel: 'ORGANIC', date_from: priorDate, date_to: currentDate,
        order_by: 'ORDER_BY_KEYWORD', direction: 'ASC',
        limit: String(SEMRUSH_POSITION_PAGE_SIZE), offset: String(offset),
    });
    // Without the business name Semrush can't match the business in local pack results, so only the organic rank comes back.
    if (businessName) params.set('target_business_name', businessName);
    const { data, meta } = await providerGet(config.apiKey, `${CAMPAIGNS_API}/${encodeURIComponent(campaignId)}/reports/overview/extended`, params, request);
    const total = meta.total;
    if (!Array.isArray(data) || data.length > SEMRUSH_POSITION_PAGE_SIZE || typeof total !== 'number'
        || !Number.isSafeInteger(total) || total < 0 || meta.offset !== offset
        || meta.date_from !== priorDate || meta.date_to !== currentDate
        || meta.campaign_id !== campaignId || meta.channel !== 'ORGANIC') throw new SemrushPositionProviderError(502);
    const rows = data.flatMap((value): SemrushPositionRow[] => {
        const row = asRecord(value);
        const keyword = label(row?.keyword);
        if (!row || !keyword || !Array.isArray(row.tracking_points)) return [];
        const points = row.tracking_points.map(asRecord);
        const before = points.find(point => point?.date === priorDate);
        const after = points.find(point => point?.date === currentDate);
        const rank = (point: Record<string, unknown> | null | undefined) => {
            const n = point?.position;
            return point?.is_crawled === true && typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
        };
        const priorPosition = rank(before);
        const position = rank(after);
        const inLocalPack = (point: typeof before, position: number | null) =>
            position !== null && Array.isArray(point?.serp_features) && point.serp_features.includes('LOCAL_PACK');
        const history = points.flatMap(point => {
            const date = point?.date;
            return point?.is_crawled === true && semrushValidSnapshotDate(date) && date >= priorDate && date <= currentDate
                ? [{ date, position: rank(point) }] : [];
        }).sort((a, b) => a.date.localeCompare(b.date));
        const volume = typeof row.volume === 'number' && Number.isInteger(row.volume) && row.volume >= 0 ? row.volume : null;
        return [{
            keyword, priorPosition, position, volume, history,
            priorLocalPack: inLocalPack(before, priorPosition),
            localPack: inLocalPack(after, position),
            movement: priorPosition != null && position != null ? priorPosition - position : null,
            url: position != null ? safeReportUrl(label(after?.url)) : null,
        }];
    });
    if (rows.length !== data.length) throw new SemrushPositionProviderError(502);
    return { rows, total, consumedRows: data.length };
}
