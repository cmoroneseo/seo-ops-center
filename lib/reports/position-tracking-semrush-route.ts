import { dateOffset } from '../gsc/history';
import { ptToday } from '../sync/months';
import { isUuid } from './access';
import {
    isSemrushRankingsPage, semrushRankingsCacheKey, semrushRankingsCacheTtl,
    vercelRankingsCache, type SemrushRankingsCache,
} from './position-tracking-semrush-cache';
import {
    getSemrushCampaigns,
    getSemrushDates,
    getSemrushPositionPage,
    SemrushPositionProviderError,
    type SemrushProjectConfig,
} from './position-tracking-semrush-provider';
import {
    SEMRUSH_HISTORY_DAYS, SEMRUSH_MAX_LOCATIONS, SEMRUSH_POSITION_MAX_OFFSET,
    SEMRUSH_POSITION_PAGE_SIZE, semrushValidCampaignId, semrushValidSnapshotDate, type SemrushPositionLocation,
} from './position-tracking-semrush';
import type { SessionOrganization } from './session-org';

export function createSemrushPositionTrackingHandler(deps: {
    authorize: () => Promise<SessionOrganization>;
    clientExists: (organizationId: string, clientId: string) => Promise<boolean>;
    loadConfig: (organizationId: string, clientId: string) => Promise<SemrushProjectConfig | null>;
    /** Used as the business name when the Semrush campaign has none saved. */
    clientName?: (organizationId: string, clientId: string) => Promise<string | null>;
    listCampaigns?: typeof getSemrushCampaigns;
    listDates?: typeof getSemrushDates;
    getPage?: typeof getSemrushPositionPage;
    rankingsCache?: SemrushRankingsCache;
    now: () => Date;
}) {
    const campaigns = deps.listCampaigns ?? getSemrushCampaigns;
    const dates = deps.listDates ?? getSemrushDates;
    const page = deps.getPage ?? getSemrushPositionPage;
    const rankingsCache = deps.rankingsCache ?? (deps.getPage ? undefined : vercelRankingsCache);
    const json = (data: unknown, status = 200) => Response.json(data, {
        status, headers: { 'Cache-Control': 'private, no-store' },
    });

    return async function POST(request: Request) {
        const origin = request.headers.get('origin');
        if (origin && origin !== new URL(request.url).origin) return json({ error: 'Forbidden.' }, 403);
        if (!request.headers.get('content-type')?.startsWith('application/json')) {
            return json({ error: 'Use a JSON request.' }, 415);
        }
        const auth = await deps.authorize();
        if (!auth.ok) return json({ error: auth.error }, auth.status);
        if (auth.role === 'viewer') return json({ error: 'Organization staff are required to load Semrush data.' }, 403);

        const body = await request.json().catch(() => null);
        if (!body || !isUuid(body.client) || !['campaigns', 'dates', 'positions'].includes(body.action)) {
            return json({ error: 'Choose a client and a Semrush report action.' }, 400);
        }
        if (body.team !== auth.organizationId) return json({ error: 'The organization changed. Reopen the report and try again.' }, 409);
        const campaignIds: unknown = body.campaignIds;
        const selectedIds = new Set<string>();
        if (body.action !== 'campaigns') {
            if (Array.isArray(campaignIds) && campaignIds.length > SEMRUSH_MAX_LOCATIONS) {
                return json({ error: `Choose up to ${SEMRUSH_MAX_LOCATIONS} locations at once.` }, 400);
            }
            if (!Array.isArray(campaignIds) || !campaignIds.length || !campaignIds.every(semrushValidCampaignId)
                || new Set(campaignIds).size !== campaignIds.length) {
                return json({ error: 'Choose at least one location.' }, 400);
            }
            for (const id of campaignIds) selectedIds.add(id);
        }
        const today = ptToday(deps.now());
        const earliest = dateOffset(today, -SEMRUSH_HISTORY_DAYS);
        if (body.action === 'positions' && (
            !semrushValidSnapshotDate(body.priorDate) || !semrushValidSnapshotDate(body.currentDate)
            || body.priorDate < earliest || body.currentDate > today || body.priorDate >= body.currentDate
        )) return json({ error: 'Choose two different available snapshot dates.' }, 400);

        try {
            if (!await deps.clientExists(auth.organizationId, body.client)) return json({ error: 'Client not found.' }, 404);
            const config = await deps.loadConfig(auth.organizationId, body.client);
            if (!config) return json({ state: 'not_configured' });
            const availableCampaigns = await campaigns(config);
            if (body.action === 'campaigns') return json({ state: 'campaigns', campaigns: availableCampaigns });

            // Never pass a campaign ID to Semrush until it is confirmed under this client's mapped project.
            const selected = availableCampaigns.filter(campaign => selectedIds.has(campaign.id));
            if (selected.length !== selectedIds.size) return json({ error: 'Campaign not found for this client.' }, 404);

            const { priorDate, currentDate } = body;
            const fallbackName = selected.some(campaign => !campaign.businessName) && deps.clientName
                ? await deps.clientName(auth.organizationId, body.client) : null;
            if (body.action === 'dates') {
                const [first, ...others] = await Promise.all(selected.map(campaign => dates(config, campaign.id, earliest, today)));
                const shared = first.filter(date => others.every(list => list.includes(date))).sort().reverse();
                return json({ state: 'dates', dates: shared });
            }
            const availableDates = await Promise.all(selected.map(campaign => dates(config, campaign.id, priorDate, currentDate)));
            if (!availableDates.every(list => list.includes(priorDate) && list.includes(currentDate))) {
                return json({ error: 'Semrush does not have both snapshots for these dates. Reload available dates.' }, 400);
            }

            const ttl = semrushRankingsCacheTtl(priorDate, currentDate, today);
            const locations = await Promise.all(selected.map(async (campaign): Promise<SemrushPositionLocation> => {
                const rows: SemrushPositionLocation['rows'] = [];
                let total: number;
                let offset = 0;
                do {
                    const input = { campaignId: campaign.id, priorDate, currentDate, offset, businessName: campaign.businessName ?? fallbackName };
                    let result;
                    if (rankingsCache && ttl !== null) {
                        const key = semrushRankingsCacheKey({ organizationId: auth.organizationId, ...input });
                        let cached: unknown;
                        try {
                            cached = await rankingsCache.get(key);
                        } catch {
                            // A cache read failure is a miss.
                        }
                        if (isSemrushRankingsPage(cached)) {
                            result = cached;
                        } else {
                            result = await page(config, input);
                            try {
                                await rankingsCache.set(key, result, ttl);
                            } catch {
                                // The fetched page can still be returned.
                            }
                        }
                    } else {
                        result = await page(config, input);
                    }
                    rows.push(...result.rows);
                    total = result.total;
                    offset += SEMRUSH_POSITION_PAGE_SIZE;
                } while (offset < total && offset <= SEMRUSH_POSITION_MAX_OFFSET);
                return { campaign, rows, total, truncated: offset < total };
            }));

            return json({ state: 'positions', priorDate, currentDate, locations });
        } catch (error) {
            if (error instanceof SemrushPositionProviderError) {
                if (error.kind === 'units' || error.status === 402) {
                    return json({ error: 'Semrush reported that no API units are left. Check the unit balance and try again later.' }, 429);
                }
                if (error.kind === 'rate_limit' || error.status === 429) {
                    return json({ error: 'Semrush is receiving too many requests right now. Wait a moment and try again.' }, 429);
                }
                if (error.status === 401 || error.status === 403) {
                    return json({ error: 'Semrush denied access to the configured project. Check the v4 key and project permissions.' }, 502);
                }
            }
            return json({ error: 'Semrush Position Tracking could not return data. Try again later.' }, 502);
        }
    };
}
