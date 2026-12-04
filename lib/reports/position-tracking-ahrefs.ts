import type { RankTrackerOptions, RankTrackerResult } from '../sync/fetchAhrefsRankTracker';
import { dateOffset } from '../gsc/history';
import { buildCsv } from '../site-inventory/csv';
import { ptToday } from '../sync/months';
import { isUuid } from './access';
import { isPositionTrackingRange, safeReportUrl } from './position-tracking';
import type { SessionOrganization } from './session-org';

export const AHREFS_POSITION_LIMIT = 100;
export const AHREFS_POSITION_HISTORY_DAYS = 180;
export type RankDevice = 'desktop' | 'mobile';

export interface AhrefsPositionRow {
    keyword: string;
    location: string | null;
    priorLocation: string | null;
    position: number | null;
    priorPosition: number | null;
    movement: number | null;
    rankingUrl: string | null;
    checkedAt: string | null;
    priorCheckedAt: string | null;
}

export type AhrefsPositionReport =
    | { state: 'not_configured' }
    | { state: 'ready'; device: RankDevice; currentDate: string; priorDate: string; rows: AhrefsPositionRow[]; rowLimit: number };

function validDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const timestamp = Date.parse(value + 'T00:00:00.000Z');
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

const positiveRank = (value: unknown): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
const label = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;

export function ahrefsPositionRows(rows: Extract<RankTrackerResult, { status: 'ok' }>['rows']): AhrefsPositionRow[] {
    return rows.slice(0, AHREFS_POSITION_LIMIT).flatMap(row => {
        const keyword = label(row.keyword);
        if (!keyword) return [];
        const current = positiveRank(row.position);
        const prior = positiveRank(row.positionPrev);
        const location = label(row.location);
        const priorLocation = label(row.locationPrevious);
        const first = row.checkedAt?.slice(0, 10);
        const second = row.checkedAtPrevious?.slice(0, 10);
        return [{
            keyword, location, priorLocation,
            position: current,
            priorPosition: prior,
            movement: current !== null && prior !== null && (!location || !priorLocation || location === priorLocation)
                ? prior - current : null,
            rankingUrl: safeReportUrl(row.url),
            checkedAt: validDate(first) ? first : null,
            priorCheckedAt: validDate(second) ? second : null,
        }];
    });
}

export function ahrefsPositionCsv(report: Extract<AhrefsPositionReport, { state: 'ready' }>, rows: AhrefsPositionRow[], clientName: string): string {
    return buildCsv(
        ['Client', 'Source', 'Search engine', 'Device', 'Keyword', 'Location', 'Prior location', 'Current snapshot date',
            'Comparison snapshot date', 'Last checked', 'Comparison last checked', 'Position', 'Comparison position',
            'Position improvement', 'Ranking URL'],
        rows.map(row => [
            clientName, 'Ahrefs Rank Tracker', 'Google organic', report.device, row.keyword, row.location, row.priorLocation,
            report.currentDate, report.priorDate, row.checkedAt, row.priorCheckedAt, row.position, row.priorPosition,
            row.movement, row.rankingUrl,
        ]),
    );
}

export function createAhrefsPositionTrackingHandler(deps: {
    enabled: () => boolean;
    authorize: () => Promise<SessionOrganization>;
    clientExists: (organizationId: string, clientId: string) => Promise<boolean>;
    getRanks: (clientId: string, priorDate: string, currentDate: string, options: RankTrackerOptions) => Promise<RankTrackerResult>;
    now: () => Date;
}) {
    function json(data: unknown, status = 200) {
        return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
    }

    return async function POST(request: Request) {
        if (!deps.enabled()) return json({ error: 'Position tracking is unavailable.' }, 404);
        const origin = request.headers.get('origin');
        if (origin && origin !== new URL(request.url).origin) return json({ error: 'Forbidden.' }, 403);
        const auth = await deps.authorize();
        if (!auth.ok) return json({ error: auth.error }, auth.status);
        if (auth.role === 'viewer') return json({ error: 'An organization member is required to load Ahrefs ranks.' }, 403);

        const today = ptToday(deps.now());
        const body = await request.json().catch(() => null);
        if (!body || !isUuid(body.client) || !isPositionTrackingRange(body.days)
            || !validDate(body.currentDate) || body.currentDate > today
            || body.currentDate < dateOffset(today, -AHREFS_POSITION_HISTORY_DAYS)
            || (body.device !== 'desktop' && body.device !== 'mobile')) {
            return json({ error: 'Choose a client, device, comparison range, and a date within the last 180 days.' }, 400);
        }
        if (body.team !== auth.organizationId) return json({ error: 'The organization changed. Reopen the report and try again.' }, 409);
        try {
            if (!await deps.clientExists(auth.organizationId, body.client)) return json({ error: 'Client not found.' }, 404);
            const priorDate = dateOffset(body.currentDate, -Number(body.days));
            const response = await deps.getRanks(body.client, priorDate, body.currentDate, {
                organizationId: auth.organizationId,
                device: body.device,
                limit: AHREFS_POSITION_LIMIT,
                sortBy: 'position',
                sortDir: 'asc',
                includeSnapshotDetails: true,
            });
            if (response.status === 'not_configured') return json({ state: 'not_configured' });
            if (response.status !== 'ok') return json({ error: 'Ahrefs Rank Tracker could not return data. Check the connection or try again later.' }, 502);
            return json({
                state: 'ready', device: body.device, currentDate: body.currentDate,
                priorDate, rows: ahrefsPositionRows(response.rows), rowLimit: AHREFS_POSITION_LIMIT,
            });
        } catch {
            return json({ error: 'Ahrefs Rank Tracker could not return data. Try again later.' }, 502);
        }
    };
}
