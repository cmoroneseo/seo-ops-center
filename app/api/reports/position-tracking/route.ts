import { keywordTrackingEnabled } from '@/lib/keyword-tracking/flag';
import { loadPositionTrackingReport } from '@/lib/reports/position-tracking-load';
import { createPositionTrackingHandler } from '@/lib/reports/position-tracking-route';
import { resolveSessionOrganization } from '@/lib/reports/session-org';
import type { SearchReportingAdmin } from '@/lib/search-reporting/load';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export const GET = createPositionTrackingHandler({
    enabled: keywordTrackingEnabled,
    authorize: resolveSessionOrganization,
    load: scope => loadPositionTrackingReport({
        ...scope, now: new Date(), db: createAdminClient() as unknown as SearchReportingAdmin,
    }),
});
