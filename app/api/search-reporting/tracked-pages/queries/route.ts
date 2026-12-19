import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { createTrackedPageQueriesHandler, type TrackedPagesDb } from '@/lib/search-reporting/tracked-pages-route';

export const dynamic = 'force-dynamic';

export const GET = createTrackedPageQueriesHandler({
    authorize: requireClientOrgMember,
    admin: () => createAdminClient() as unknown as TrackedPagesDb,
});
