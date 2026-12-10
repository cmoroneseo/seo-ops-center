import { guidedSetupEnabledForClient } from '@/lib/guided-setup/flags';
import { createGuidedSetupHandlers } from '@/lib/guided-setup/handlers';
import { loadGuidedSetup } from '@/lib/guided-setup/server';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';

export const { GET } = createGuidedSetupHandlers({
    enabledForClient: guidedSetupEnabledForClient,
    authorize: requireClientOrgMember,
    load: loadGuidedSetup,
});
