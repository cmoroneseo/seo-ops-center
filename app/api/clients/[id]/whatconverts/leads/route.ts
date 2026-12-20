import { requireClientIntegrationManager, requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { configured } from '@/lib/whatconverts/client';
import { syncEnabled } from '@/lib/whatconverts/flags';
import { createLeadsHandler } from '@/lib/whatconverts/routes';

export const dynamic = 'force-dynamic';
export const GET = createLeadsHandler({
    member: requireClientOrgMember,
    manager: requireClientIntegrationManager,
    connected: org => syncEnabled(process.env, org) && configured(process.env),
    db: createAdminClient,
});
