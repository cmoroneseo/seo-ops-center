'use server';

import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerOperations, type WorkArea } from '@/lib/dashboard/task-workspace';
import { createUserSupabaseClient } from '@/lib/supabase/server';

// Return only editor context. The shared forms load their own records under user RLS.
export async function openOwnerOperation(area: WorkArea, clientId: string | null) {
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') return null;
    const access = ownerOperations(process.env, boot.session, area);
    if (!access) return null;
    if (clientId === null && area === 'clients') return { ...access, client: null, locked: false };
    if (typeof clientId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId)) return null;
    const db = await createUserSupabaseClient();
    const { data: client, error } = await db.from('clients').select('id,name,domain')
        .eq('organization_id', access.organizationId).eq('id', clientId).maybeSingle();
    if (error || !client) return null;
    if (area !== 'clients') return { ...access, client, locked: false };
    const pieces = await db.from('deliverable_pieces').select('id')
        .eq('organization_id', access.organizationId).eq('client_id', clientId).limit(1);
    if (pieces.error || !pieces.data) return null;
    return { ...access, client, locked: pieces.data.length > 0 };
}
