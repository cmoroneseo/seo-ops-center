import { NextRequest, NextResponse } from 'next/server';
import { fetchGoogleStatus, handleSearchEventsCron } from '@/lib/search-events/cron';
import { searchEventsEnabled } from '@/lib/search-events/flag';
import { applyGoogleWritePlan } from '@/lib/search-events/store';
import { cronAuthorized } from '@/lib/security/cron-auth';
import { createAdminClient } from '@/lib/supabase/admin';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/**
 * Google Search Status Dashboard sync, twice a day (03:00 and 15:00 UTC).
 * SEARCH_EVENTS_ENABLED must be the exact string true. Otherwise this returns
 * without calling Google or writing anything.
 */
export async function GET(req: NextRequest) {
    if (!cronAuthorized(req)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const result = await handleSearchEventsCron({
        enabled: () => searchEventsEnabled(),
        read: () => fetchGoogleStatus(),
        write: (plan, now) => applyGoogleWritePlan(createAdminClient(), plan, now),
        now: () => new Date(),
    });
    if ('error' in result) {
        console.warn('[search-events] sync failed', { reason: result.error });
        return NextResponse.json(result, { status: 500 });
    }
    return NextResponse.json(result);
}
