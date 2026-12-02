import type { SupabaseClient } from '@supabase/supabase-js';

import type { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { loadSiteInventorySearch } from '@/lib/supabase/site-inventory-search';

export function createSiteSearchJoinHandler({
    authorize, createAdmin, now,
}: {
    authorize: typeof requireClientOrgMember;
    createAdmin: () => SupabaseClient;
    now?: () => Date;
}) {
    return async function GET(request: Request) {
        const clientId = new URL(request.url).searchParams.get('clientId');
        const auth = await authorize(clientId);
        if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
        try {
            const data = await loadSiteInventorySearch(createAdmin(), auth.organizationId, auth.clientId, now?.());
            return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
        } catch {
            console.error('[site-inventory/search-join] read failed');
            return Response.json({ error: 'Unable to load Search Console data' }, { status: 500 });
        }
    };
}
