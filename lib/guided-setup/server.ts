import { createAdminClient } from '@/lib/supabase/admin';
import { profileFromStored } from '@/lib/topical-map/profile';
import { applyAutoTicks } from './auto-tick-server';
import type { GuidedSetupData, GuidedSetupScope } from './handlers';
import { guidedSetupProgress } from './steps';

/** Reconcile and read setup facts for an allowlisted, authorized client. */
export async function loadGuidedSetup(
    { clientId, organizationId }: GuidedSetupScope,
    admin = createAdminClient(),
): Promise<GuidedSetupData> {
    const [{ googleAccess }, client] = await Promise.all([
        applyAutoTicks(admin, { organizationId, clientId }),
        admin
            .from('clients')
            .select('custom_fields')
            .eq('organization_id', organizationId)
            .eq('id', clientId)
            .maybeSingle(),
    ]);

    if (client.error || !client.data) throw new Error('Unable to load guided setup facts');

    const profile = profileFromStored(client.data.custom_fields?.topical_map_profile);
    const progress = guidedSetupProgress({
        googleAccess,
        keywords: profile?.keywords ?? [],
        rivals: profile?.rivals ?? [],
    });
    return { enabled: true, progress, steps: progress.steps, googleAccess };
}
