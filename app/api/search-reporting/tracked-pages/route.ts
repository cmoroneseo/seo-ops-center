import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { createTrackedPagesHandler, type TrackedPagesAdmin } from '@/lib/search-reporting/tracked-pages-route';
import { loadUrlResults } from '@/lib/search-reporting/url-results-load';

export const dynamic = 'force-dynamic';

const handler = createTrackedPagesHandler({
    authorize: requireClientOrgMember,
    db: () => createAdminClient() as unknown as TrackedPagesAdmin,
    loadResults: loadUrlResults,
    now: () => new Date(),
});

export async function GET(req: Request) {
    return handler.GET(req);
}

export async function POST(req: Request) {
    return handler.POST(req);
}
