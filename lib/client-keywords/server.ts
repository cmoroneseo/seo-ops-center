import { guidedSetupEnabledForClient } from '../guided-setup/flags';
import { createSupabaseStore } from '../keyword-tracking/store';
import { requireClientOrgMember } from '../security/tenant-authz';
import { createUserSupabaseClient } from '../supabase/server';
import { createClientKeywordHandlers } from './handlers';
import { createClientKeywordStore } from './store';

export const clientKeywordHandlers = createClientKeywordHandlers({
    enabledForClient: guidedSetupEnabledForClient,
    authorize: requireClientOrgMember,
    async stores() {
        const userClient = await createUserSupabaseClient();
        return { keywords: createClientKeywordStore(userClient), tracking: createSupabaseStore(userClient) };
    },
});
