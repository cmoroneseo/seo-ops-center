import { createAhrefsPositionTrackingHandler } from '@/lib/reports/position-tracking-ahrefs';
import { resolveSessionOrganization } from '@/lib/reports/session-org';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchAhrefsRankTracker } from '@/lib/sync/fetchAhrefsRankTracker';

export const dynamic = 'force-dynamic';

export const POST = createAhrefsPositionTrackingHandler({
    enabled: () => true,
    authorize: resolveSessionOrganization,
    clientExists: async (organizationId, clientId) => {
        const { data, error } = await createAdminClient().from('clients').select('id')
            .eq('organization_id', organizationId).eq('id', clientId).maybeSingle();
        if (error) throw new Error('Unable to verify the client.');
        return data != null;
    },
    getRanks: fetchAhrefsRankTracker,
    now: () => new Date(),
});
