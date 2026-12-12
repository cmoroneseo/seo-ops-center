import type { DashboardSession } from '../organization/dashboard-session';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Only pass a session built by loadDashboardBootstrap from auth.getUser().
// A client selection, an email, or an organization-wide preview flag cannot grant access.
export function ownerPilot(env: Record<string, string | undefined>, session?: DashboardSession | null) {
    if (env.SEO_OPS_OWNER_PILOT !== 'true' || !session?.organization) return null;
    const org = session.organization.id;
    const member = session.memberships.find((m) => m.organizationId === org);
    return member ? ownerPilotIdentity(env, member) : null;
}

export function ownerPilotIdentity(
    env: Record<string, string | undefined>,
    member: { organizationId: string; role: string; userId: string },
) {
    if (env.SEO_OPS_OWNER_PILOT !== 'true') return null;
    const { SEO_OPS_OWNER_USER_ID: user, SEO_OPS_OWNER_ORG_ID: org } = env;
    if (!user || !org || !uuid.test(user) || !uuid.test(org)) return null;
    if (member.organizationId !== org) return null;
    if (member.userId !== user || member.role !== 'owner') return null;
    return { organizationId: org, userId: user };
}

export function selectedPilotClient<T extends { id: string }>(clients: T[], requested?: string | string[]) {
    if (requested === undefined) return clients[0] ?? null;
    if (typeof requested !== 'string' || !uuid.test(requested)) return null;
    return clients.find((c) => c.id === requested) ?? null;
}
