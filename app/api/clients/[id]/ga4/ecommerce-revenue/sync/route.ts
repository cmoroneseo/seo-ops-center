import { createEcommerceBackfillHandler } from '@/lib/ga4/ecommerce-backfill';
import { ga4HistoryEnabled } from '@/lib/ga4/flags';
import { postReport } from '@/lib/ga4/live';
import { requireClientIntegrationManager } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { getGoogleAccessToken } from '@/lib/sync/token';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export const POST = createEcommerceBackfillHandler({
    manager: requireClientIntegrationManager,
    enabled: org => ga4HistoryEnabled(process.env, org),
    db: createAdminClient,
    now: () => new Date(),
    getToken: getGoogleAccessToken,
    postReport,
});
