/**
 * The server credential sees the entire agency. Bind it to one trusted org so
 * another tenant's integration manager cannot claim an agency profile by ID.
 * Mappings can be prepared before the exact-string sync switch is enabled.
 */
export function agencyOrg(env: NodeJS.ProcessEnv): string | null {
    const id = env.WHATCONVERTS_ORG_ID?.trim().toLowerCase();
    return id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ? id : null;
}

export function syncEnabled(env: NodeJS.ProcessEnv, organizationId: string): boolean {
    return env.WHATCONVERTS_SYNC_ENABLED === 'true' && agencyOrg(env) === organizationId;
}
