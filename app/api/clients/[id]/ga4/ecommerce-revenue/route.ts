import { createRevenueHandler } from '@/lib/ga4/ecommerce-route';
import { ga4HistoryEnabled } from '@/lib/ga4/flags';
import type { SearchReportingAdmin } from '@/lib/search-reporting/load';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const GET = createRevenueHandler({
    member: requireClientOrgMember,
    enabled: org => ga4HistoryEnabled(process.env, org),
    db: () => createAdminClient() as unknown as SearchReportingAdmin,
    now: () => new Date(),
});
