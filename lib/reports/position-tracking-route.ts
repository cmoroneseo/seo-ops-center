import { isUuid } from './access';
import { isPositionTrackingRange, type PositionTrackingRange } from './position-tracking';
import type { PositionTrackingLoadResult } from './position-tracking-load';
import type { SessionOrganization } from './session-org';

export function createPositionTrackingHandler(deps: {
    enabled: () => boolean;
    authorize: () => Promise<SessionOrganization>;
    load: (scope: { organizationId: string; clientId: string; range: PositionTrackingRange }) => Promise<PositionTrackingLoadResult>;
}) {
    function json(data: unknown, status = 200) {
        return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
    }

    return async function GET(request: Request) {
        if (!deps.enabled()) return json({ error: 'Position tracking is unavailable.' }, 404);
        const auth = await deps.authorize();
        if (!auth.ok) return json({ error: auth.error }, auth.status);

        const params = new URL(request.url).searchParams;
        const clientId = params.get('client');
        const range = params.get('days') ?? '28';
        if (!isUuid(clientId) || !isPositionTrackingRange(range)) return json({ error: 'Choose a client and date range.' }, 400);
        if (params.get('team') !== auth.organizationId) return json({ error: 'The organization changed. Reopen the report and try again.' }, 409);

        const result = await deps.load({ organizationId: auth.organizationId, clientId, range });
        return result.ok ? json(result.report) : json({ error: result.error }, result.status);
    };
}
