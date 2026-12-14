import type { DashboardSession } from '../organization/dashboard-session';
import { ownerPilot } from './owner-pilot';

export function taskWorkspace(env: Record<string, string | undefined>, session: DashboardSession) {
    if (env.SEO_OPS_CLIENT_DIRECTORY !== 'true' || env.SEO_OPS_TASK_PILOT !== 'true' ||
        env.SEO_OPS_TASK_WORKSPACE !== 'true') return null;
    return ownerPilot(env, session);
}
