import { toPublicIntegration } from '@/lib/integrations/public-integration';
import { deriveGoogleAccess, GOOGLE_ACCESS_SERVICES } from '@/lib/onboarding/google-access';
import { createAdminClient } from '@/lib/supabase/admin';
import { profileFromStored } from '@/lib/topical-map/profile';
import type { GuidedSetupData, GuidedSetupScope } from './handlers';
import { guidedSetupProgress } from './steps';

/** Read setup facts for a client whose organization membership has been verified. */
export async function loadGuidedSetup(
    { clientId, organizationId }: GuidedSetupScope,
    admin = createAdminClient(),
): Promise<GuidedSetupData> {
    const [integrations, client] = await Promise.all([
        admin
            .from('client_integrations')
            .select('id, organization_id, client_id, service, credentials, connected_at, sync_status, error_message')
            .eq('organization_id', organizationId)
            .eq('client_id', clientId)
            .in('service', GOOGLE_ACCESS_SERVICES),
        admin
            .from('clients')
            .select('custom_fields')
            .eq('organization_id', organizationId)
            .eq('id', clientId)
            .maybeSingle(),
    ]);

    if (integrations.error || client.error || !client.data) throw new Error('Unable to load guided setup facts');

    const googleAccess = deriveGoogleAccess(integrations.data.map(toPublicIntegration));
    const profile = profileFromStored(client.data.custom_fields?.topical_map_profile);
    const progress = guidedSetupProgress({
        googleAccess,
        keywords: profile?.keywords ?? [],
        rivals: profile?.rivals ?? [],
    });
    return { enabled: true, progress, steps: progress.steps, googleAccess };
}
