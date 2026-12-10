import { createAdminClient } from '@/lib/supabase/admin';
import type { GuidedSetupAction, GuidedSetupPreferences, GuidedSetupScope } from './handlers';
import type { GuidedSetupStepId } from './steps';

type ProgressRow = {
    skipped_steps: GuidedSetupStepId[];
    dismissed_at: string | null;
};

function rowToPreferences(row: ProgressRow | null): GuidedSetupPreferences {
    return { skippedSteps: row?.skipped_steps ?? [], dismissedAt: row?.dismissed_at ?? null };
}

export async function readGuidedSetupPreferences(
    { clientId, organizationId }: GuidedSetupScope,
    admin: ReturnType<typeof createAdminClient>,
): Promise<GuidedSetupPreferences> {
    const { data, error } = await admin
        .from('client_setup_progress')
        .select('skipped_steps, dismissed_at')
        .eq('client_id', clientId)
        .eq('organization_id', organizationId)
        .maybeSingle<ProgressRow>();

    if (error && error.code !== '42P01' && error.code !== 'PGRST205') {
        throw new Error('Unable to load guided setup progress');
    }
    return rowToPreferences(data);
}

export async function saveGuidedSetupPreferences(
    { clientId, organizationId }: GuidedSetupScope,
    action: GuidedSetupAction,
    admin = createAdminClient(),
): Promise<GuidedSetupPreferences> {
    const { data, error } = await admin.rpc('update_client_setup_progress', {
        p_client_id: clientId,
        p_organization_id: organizationId,
        p_action: action.action,
        p_step: action.action === 'dismiss' ? null : action.step,
    }).single<ProgressRow>();
    if (error || !data) throw new Error('Unable to save guided setup progress');
    return rowToPreferences(data);
}
