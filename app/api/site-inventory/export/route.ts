import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createSiteInventoryExportHandler } from '@/lib/site-inventory/export-route';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSiteInventory, getSiteInventoryExportLinks } from '@/lib/supabase/site-inventory';

export const maxDuration = 60;

export const GET = createSiteInventoryExportHandler({
    authorize: requireClientOrgMember,
    createAdmin: createAdminClient,
    getInventory: getSiteInventory,
    getLinks: getSiteInventoryExportLinks,
});
