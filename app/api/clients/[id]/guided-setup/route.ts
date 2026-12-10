import { guidedSetupEnabledForClient } from '@/lib/guided-setup/flags';
import { createGuidedSetupHandlers } from '@/lib/guided-setup/handlers';
import { saveGuidedSetupPreferences } from '@/lib/guided-setup/progress-store';
import { loadGuidedSetup } from '@/lib/guided-setup/server';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';

export const { GET, POST } = createGuidedSetupHandlers({
    enabledForClient: guidedSetupEnabledForClient,
    authorize: requireClientOrgMember,
    load: loadGuidedSetup,
    save: saveGuidedSetupPreferences,
});
