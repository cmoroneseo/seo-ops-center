import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { createTrackedPagesHandler } from '@/lib/search-reporting/tracked-pages-route';
import { loadTrackedPages } from '@/lib/search-reporting/tracked-pages-load';
import type { TrackedPagesDb } from '@/lib/search-reporting/tracked-pages-route';

export const dynamic = 'force-dynamic';

const handler = createTrackedPagesHandler({
    authorize: requireClientOrgMember,
    load: loadTrackedPages,
    admin: () => createAdminClient() as unknown as TrackedPagesDb,
    now: () => new Date(),
});

export async function GET(request: Request) {
    return handler.GET(request);
}

export async function POST(request: Request) {
    return handler.POST(request);
}
