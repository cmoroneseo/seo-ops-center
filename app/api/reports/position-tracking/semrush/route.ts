import { createSemrushPositionTrackingHandler } from '@/lib/reports/position-tracking-semrush-route';
import { resolveSessionOrganization } from '@/lib/reports/session-org';
import { loadSemrushClientConfig } from '@/lib/reports/semrush-config';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = createSemrushPositionTrackingHandler({
    authorize: resolveSessionOrganization,
    clientExists: async (organizationId, clientId) => {
        const { data, error } = await createAdminClient().from('clients').select('id')
            .eq('organization_id', organizationId).eq('id', clientId).maybeSingle();
        if (error) throw new Error('Unable to verify the client.');
        return data != null;
    },
    clientName: async (organizationId, clientId) => {
        const { data } = await createAdminClient().from('clients').select('name')
            .eq('organization_id', organizationId).eq('id', clientId).maybeSingle();
        return typeof data?.name === 'string' && data.name.trim() ? data.name.trim() : null;
    },
    loadConfig: loadSemrushClientConfig,
    now: () => new Date(),
});
