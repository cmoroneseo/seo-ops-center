import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { loadNewPages } from '@/lib/search-reporting/new-pages-load';
import { createNewPagesHandler } from '@/lib/search-reporting/new-pages-route';

export const dynamic = 'force-dynamic';

export const GET = createNewPagesHandler({
    authorize: requireClientOrgMember,
    load: loadNewPages,
    now: () => new Date(),
});
