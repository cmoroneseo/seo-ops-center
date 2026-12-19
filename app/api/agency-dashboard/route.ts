import { ownerPilotIdentity } from '@/lib/dashboard/owner-pilot';
import { NextResponse } from 'next/server';
import { agencyDashboardEnabled } from '@/lib/agency-dashboard/flags';
import { loadTrackedPagePriorities } from '@/lib/search-reporting/tracked-pages-priorities';
import { loadAgencyDashboard } from '@/lib/agency-dashboard/load';
import { isDashboardRange } from '@/lib/agency-dashboard/range';
import { teamMatchesSession } from '@/lib/agency-dashboard/request';
import { resolveSessionOrganization } from '@/lib/reports/session-org';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
    const session = await resolveSessionOrganization();
    if (!session.ok) return NextResponse.json({ error: session.error }, { status: session.status, headers: NO_STORE });
    if (!agencyDashboardEnabled(process.env, session.organizationId)) {
        return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
    }
    const url = new URL(request.url);
    if (!teamMatchesSession(url.searchParams.get('team'), session.organizationId)) {
        return NextResponse.json({ error: 'Organization changed.' }, { status: 409, headers: NO_STORE });
    }
    const range = url.searchParams.get('range') ?? '28d';
    if (!isDashboardRange(range)) return NextResponse.json({ error: 'Choose a date range.' }, { status: 400, headers: NO_STORE });
    const pilot = url.searchParams.get('ownerPilot') === '1';
    if (pilot && !ownerPilotIdentity(process.env, session)) {
        return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
    }
    if (pilot && url.searchParams.get('trackedPriorities') === '1') {
        try {
            const items = await loadTrackedPagePriorities(session.organizationId, new Date());
            return NextResponse.json(items, { headers: NO_STORE });
        } catch {
            return NextResponse.json({ error: 'Tracked pages unavailable.' }, { status: 503, headers: NO_STORE });
        }
    }
    const result = pilot
        ? await loadAgencyDashboard(session.organizationId, range, url.searchParams.get('period') === 'previous', true)
        : await loadAgencyDashboard(session.organizationId, range);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    return NextResponse.json(result.dashboard, { headers: NO_STORE });
}
