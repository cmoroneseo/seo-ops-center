import { requireOrganizationMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { configured } from '@/lib/whatconverts/client';
import { syncEnabled } from '@/lib/whatconverts/flags';
import { createAgencySummaryHandler } from '@/lib/whatconverts/routes';

export const dynamic = 'force-dynamic';
export const GET = createAgencySummaryHandler({
    member: requireOrganizationMember,
    connected: org => syncEnabled(process.env, org) && configured(process.env),
    db: createAdminClient,
});
