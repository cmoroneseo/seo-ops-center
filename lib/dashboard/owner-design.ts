import type { DashboardSession } from '../organization/dashboard-session';
import { ownerOperations } from './task-workspace';

export const OWNER_DESIGN_COOKIE = 'seo-owner-design';

export function ownerDesign(env: Record<string, string | undefined>, session?: DashboardSession | null) {
    if (!session || env.SEO_OPS_OWNER_DESIGN !== 'true' || !ownerOperations(env, session, 'deliverables')) return null;
    return ownerOperations(env, session, 'campaigns');
}

/**
 * The presentation cookie only selects the redesign for a session the server
 * has already verified. On its own it never grants access.
 */
export function ownerDesignExperience(
    env: Record<string, string | undefined>,
    session: DashboardSession | null | undefined,
    cookie: string | undefined,
) {
    const design = ownerDesign(env, session);
    return {
        available: !!design,
        experience: design && cookie === 'on' ? { organizationId: design.organizationId, cobalt: true } : null,
    };
}
