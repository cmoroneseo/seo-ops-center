import { cronAuthorized } from '@/lib/security/cron-auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { handleWhatConvertsCron } from '@/lib/whatconverts/routes';
import { createWhatConvertsStore } from '@/lib/whatconverts/store';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

// Daily at 12:30 UTC, after GA4 and Bing and between hourly GSC backfills.
export async function GET(request: Request) {
    if (!cronAuthorized(request)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return handleWhatConvertsCron({
        env: process.env,
        store: () => createWhatConvertsStore(createAdminClient()),
    });
}
