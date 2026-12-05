import { dateOffset } from '../gsc/history';
import { ptToday } from '../sync/months';
import { isUuid } from './access';
import {
    getSemrushCampaigns,
    getSemrushDates,
    getSemrushPositionPage,
    SemrushPositionProviderError,
    type SemrushProjectConfig,
} from './position-tracking-semrush-provider';
import {
    SEMRUSH_HISTORY_DAYS, SEMRUSH_MAX_LOCATIONS, SEMRUSH_POSITION_MAX_OFFSET,
    SEMRUSH_POSITION_PAGE_SIZE, semrushValidCampaignId, semrushValidSnapshotDate, type SemrushPositionPage,
} from './position-tracking-semrush';
import type { SessionOrganization } from './session-org';

export function createSemrushPositionTrackingHandler(deps: {
    authorize: () => Promise<SessionOrganization>;
    clientExists: (organizationId: string, clientId: string) => Promise<boolean>;
    loadConfig: (organizationId: string, clientId: string) => Promise<SemrushProjectConfig | null>;
    listCampaigns?: typeof getSemrushCampaigns;
    listDates?: typeof getSemrushDates;
    getPage?: typeof getSemrushPositionPage;
    now: () => Date;
}) {
    const campaigns = deps.listCampaigns ?? getSemrushCampaigns;
    const dates = deps.listDates ?? getSemrushDates;
    const page = deps.getPage ?? getSemrushPositionPage;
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
            || !Number.isInteger(body.offset) || body.offset < 0 || body.offset > SEMRUSH_POSITION_MAX_OFFSET
            || body.offset % SEMRUSH_POSITION_PAGE_SIZE !== 0
        )) return json({ error: 'Choose two different available snapshot dates and a valid results page.' }, 400);

        try {
            if (!await deps.clientExists(auth.organizationId, body.client)) return json({ error: 'Client not found.' }, 404);
            const config = await deps.loadConfig(auth.organizationId, body.client);
            if (!config) return json({ state: 'not_configured' });
            const availableCampaigns = await campaigns(config);
            if (body.action === 'campaigns') return json({ state: 'campaigns', campaigns: availableCampaigns });

            // Never pass a campaign ID to Semrush until it is confirmed under this client's mapped project.
            const selected = availableCampaigns.filter(campaign => selectedIds.has(campaign.id));
            if (selected.length !== selectedIds.size) return json({ error: 'Campaign not found for this client.' }, 404);

            const { priorDate, currentDate, offset } = body;
            if (body.action === 'dates') {
                const [first, ...others] = await Promise.all(selected.map(campaign => dates(config, campaign.id, earliest, today)));
                const shared = first.filter(date => others.every(list => list.includes(date))).sort().reverse();
                return json({ state: 'dates', dates: shared });
            }
            const availableDates = await Promise.all(selected.map(campaign => dates(config, campaign.id, priorDate, currentDate)));
            if (!availableDates.every(list => list.includes(priorDate) && list.includes(currentDate))) {
                return json({ error: 'Semrush does not have both snapshots for these dates. Reload available dates.' }, 400);
            }

            const next = offset + SEMRUSH_POSITION_PAGE_SIZE;
            const pages = await Promise.all(selected.map(async (campaign): Promise<SemrushPositionPage> => {
                const result = await page(config, { campaignId: campaign.id, priorDate, currentDate, offset });
                return {
                    campaign, priorDate, currentDate, offset, rows: result.rows, total: result.total,
                    nextOffset: result.consumedRows === SEMRUSH_POSITION_PAGE_SIZE && next < result.total && next <= SEMRUSH_POSITION_MAX_OFFSET
                        ? next : null,
                };
            }));

            return json({
                state: 'positions', priorDate, currentDate, offset, pages,
                nextOffset: next <= SEMRUSH_POSITION_MAX_OFFSET && pages.some(result => next < result.total) ? next : null,
            });
        } catch (error) {
            if (error instanceof SemrushPositionProviderError) {
                if (error.status === 401 || error.status === 403) {
                    return json({ error: 'Semrush denied access to the configured project. Check the v4 key and project permissions.' }, 502);
                }
                if (error.status === 402 || error.status === 429) {
                    return json({ error: 'Semrush reported a usage limit. Check API units or try again later.' }, 429);
                }
            }
            return json({ error: 'Semrush Position Tracking could not return data. Try again later.' }, 502);
        }
    };
}
