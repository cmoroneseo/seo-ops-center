import { cronAuthorized } from '@/lib/security/cron-auth';
import { scheduleSiteCrawlSlice } from '@/lib/site-inventory/drain';
import { ACTIVE_SITE_CRAWL_STATUSES, SITE_CRAWL_STALE_MS } from '@/lib/site-inventory/run-status';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
    if (!cronAuthorized(request)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const { searchParams } = new URL(request.url);
    const runId = searchParams.get('runId');
    const depth = Number(searchParams.get('depth') ?? 0);
    if ((runId !== null && !UUID.test(runId)) || !Number.isSafeInteger(depth) || depth < 0) {
        return Response.json({ error: 'Invalid crawl slice' }, { status: 400 });
    }

    const admin = createAdminClient();
    let query = admin.from('site_crawl_runs').select('id,organization_id,client_id,url_limit')
        .in('status', ACTIVE_SITE_CRAWL_STATUSES);
    if (runId) {
        query = query.eq('id', runId);
    } else {
        // Hobby cron runs once per day. HTTP handoffs advance runs between sweeps.
        const stale = new Date(Date.now() - SITE_CRAWL_STALE_MS).toISOString();
        query = query.or(`last_progress_at.lt.${stale},and(last_progress_at.is.null,updated_at.lt.${stale})`);
    }

    const { data, error } = await query;
    if (error) return Response.json({ error: 'Unable to read active crawl runs' }, { status: 500 });

    let scheduled = 0;
    for (const run of data ?? []) {
        if (depth >= run.url_limit * 2) continue;
        scheduleSiteCrawlSlice(admin, { runId: run.id, orgId: run.organization_id, clientId: run.client_id }, request.url, depth);
        scheduled += 1;
    }
    return Response.json({ scheduled }, { status: 202 });
}

export const POST = GET;
