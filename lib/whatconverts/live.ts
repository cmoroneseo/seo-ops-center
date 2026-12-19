import { requireClientIntegrationManager, requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { createWhatConvertsHandlers } from './routes';
import { createWhatConvertsStore } from './store';

export const handlers = createWhatConvertsHandlers({
    env: process.env,
    member: requireClientOrgMember,
    manager: requireClientIntegrationManager,
    store: () => createWhatConvertsStore(createAdminClient()),
});
