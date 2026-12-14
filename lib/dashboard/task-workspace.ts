import type { DashboardSession } from '../organization/dashboard-session';
import { ownerPilot } from './owner-pilot';

export function taskWorkspace(env: Record<string, string | undefined>, session: DashboardSession) {
    if (env.SEO_OPS_CLIENT_DIRECTORY !== 'true' || env.SEO_OPS_TASK_PILOT !== 'true' ||
        env.SEO_OPS_TASK_WORKSPACE !== 'true') return null;
    return ownerPilot(env, session);
}

export type WorkArea = 'clients' | 'deliverables' | 'campaigns';

export function ownerOperations(env: Record<string, string | undefined>, session: DashboardSession, area: WorkArea) {
    if (env.SEO_OPS_OPERATIONS_WORKSPACE !== 'true') return null;
    if (area === 'deliverables' && env.SEO_OPS_DELIVERABLE_PILOT !== 'true') return null;
    if (area === 'campaigns' && (env.SEO_OPS_CAMPAIGN_PILOT !== 'true' ||
        env.NEXT_PUBLIC_CAMPAIGN_WORKSPACE !== 'true')) return null;
    if (!['clients', 'deliverables', 'campaigns'].includes(area)) return null;
    return taskWorkspace(env, session);
}
