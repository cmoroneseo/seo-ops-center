import { createAdminClient } from '@/lib/supabase/admin';
import { profileFromStored } from '@/lib/topical-map/profile';
import { applyAutoTicks } from './auto-tick-server';
import type { GuidedSetupData, GuidedSetupScope } from './handlers';
import { readGuidedSetupPreferences } from './progress-store';
import { guidedSetupProgress } from './steps';

/** Reconcile and read setup facts for an allowlisted, authorized client. */
export async function loadGuidedSetupFacts(
    { clientId, organizationId }: GuidedSetupScope,
    admin = createAdminClient(),
) {
    const [{ googleAccess }, client, preferences] = await Promise.all([
        applyAutoTicks(admin, { organizationId, clientId }),
        admin
            .from('clients')
            .select('custom_fields')
            .eq('organization_id', organizationId)
            .eq('id', clientId)
            .maybeSingle(),
        readGuidedSetupPreferences({ clientId, organizationId }, admin),
    ]);

    if (client.error || !client.data) throw new Error('Unable to load guided setup facts');

    const profile = profileFromStored(client.data.custom_fields?.topical_map_profile);
    return {
        googleAccess,
        keywords: profile?.keywords ?? [],
        rivals: profile?.rivals ?? [],
        preferences,
    };
}

export async function loadGuidedSetup(
    scope: GuidedSetupScope,
    admin = createAdminClient(),
): Promise<GuidedSetupData> {
    const { preferences, ...facts } = await loadGuidedSetupFacts(scope, admin);
    const progress = guidedSetupProgress({ ...facts, skippedSteps: preferences.skippedSteps });
    return { enabled: true, progress, steps: progress.steps, googleAccess: facts.googleAccess, ...preferences };
}
