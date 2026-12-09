import { NextRequest, NextResponse } from 'next/server';
import { createGscBackfillHandler } from '@/lib/gsc/backfill-cron';
import { cronAuthorized } from '@/lib/security/cron-auth';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/**
 * Historical Search Console backfill.
 *
 * Hobby cron can run once per day per expression, so vercel.json registers one
 * wake per hour. Each wake saves a batch inside this function, then publishes
 * the next batch to the gsc-v2-backfill queue. The queue invokes a separate
 * function, so the deployment never calls its own URL (that self-call is what
 * Vercel answers with HTTP 508 after a handful of hops). A live sync_runs lock
 * keeps the next hour from starting a second run. A failed publish is stored
 * on that lock as error_summary.message = continuation_queue_failed.
 * Idle jobs with a future available_at (parked demos, quota backoff, missing
 * Google tokens) are not claimed.
 *
 * Days saved out of 486, per client:
 *   select client_id, status, cursor_date,
 *     case when cursor_date is null then 0
 *       else greatest(0, least(486,
 *         ((now() at time zone 'America/Los_Angeles')::date - cursor_date) + 1))
 *     end as days_done,
 *     486 as days_total
 *   from gsc_sync_jobs
 *   where kind = 'v2_backfill'
 *   order by client_id;
 * The same snapshot is written to sync_runs.source_outcomes where service = 'gsc_v2_backfill'.
 * The hourly wake also fills AI Search snapshots within its remaining time.
 */
const handler = createGscBackfillHandler(maxDuration);

export async function GET(req: NextRequest) {
    if (!cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return handler(req);
}
