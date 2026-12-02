import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createSiteSearchJoinHandler } from '@/lib/site-inventory/search-join-route';
import { createAdminClient } from '@/lib/supabase/admin';

export const maxDuration = 30;

export const GET = createSiteSearchJoinHandler({
    authorize: requireClientOrgMember,
    createAdmin: createAdminClient,
});
