import type { DashboardSession } from '../organization/dashboard-session';
import { ownerOperations } from './task-workspace';

export function ownerDesign(env: Record<string, string | undefined>, session?: DashboardSession | null) {
    if (!session || env.SEO_OPS_OWNER_DESIGN !== 'true' || !ownerOperations(env, session, 'deliverables')) return null;
    return ownerOperations(env, session, 'campaigns');
}
