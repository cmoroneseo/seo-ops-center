import { verifyBotKey } from '../bots/auth.ts';
import { requireClientIntegrationManager, requireClientOrgMember } from '../security/tenant-authz.ts';
import { createAdminClient } from '../supabase/admin.ts';
import { createStationStore, stationClientInScope } from '../supabase/client-stations.ts';
import { stationLineEnabled } from './flags.ts';
import { botStationAuthorization, createStationHandlers, userStationAuthorization } from './handlers.ts';

const shared = {
    enabled: stationLineEnabled,
    createStore: () => createStationStore(createAdminClient()),
};

export const userStationHandlers = createStationHandlers({
    ...shared,
    authorize: userStationAuthorization(requireClientOrgMember, requireClientIntegrationManager),
});

export const botStationHandlers = createStationHandlers({
    ...shared,
    authorize: botStationAuthorization(
        token => verifyBotKey(token, createAdminClient),
        scope => stationClientInScope(createAdminClient(), scope),
    ),
});
