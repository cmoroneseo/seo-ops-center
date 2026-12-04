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
import { SEMRUSH_HISTORY_DAYS, SEMRUSH_POSITION_MAX_OFFSET, SEMRUSH_POSITION_PAGE_SIZE, semrushValidCampaignId, semrushValidSnapshotDate } from './position-tracking-semrush';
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
        if (body.action !== 'campaigns' && !semrushValidCampaignId(body.campaignId)) return json({ error: 'Choose a campaign.' }, 400);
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
            const campaign = availableCampaigns.find(candidate => candidate.id === body.campaignId);
            if (!campaign) return json({ error: 'Campaign not found for this client.' }, 404);
            if (body.action === 'dates') {
                return json({ state: 'dates', dates: await dates(config, campaign.id, earliest, today) });
            }
            const { priorDate, currentDate, offset } = body;
            const availableDates = await dates(config, campaign.id, priorDate, currentDate);
            if (!availableDates.includes(priorDate) || !availableDates.includes(currentDate)) {
                return json({ error: 'Semrush does not have both snapshots for these dates. Reload available dates.' }, 400);
            }

            const result = await page(config, { campaignId: campaign.id, priorDate, currentDate, offset });
            const next = offset + SEMRUSH_POSITION_PAGE_SIZE;
            return json({
                state: 'positions', campaign, priorDate, currentDate, offset, rows: result.rows, total: result.total,
                nextOffset: result.consumedRows === SEMRUSH_POSITION_PAGE_SIZE && next < result.total && next <= SEMRUSH_POSITION_MAX_OFFSET
                    ? next : null,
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
