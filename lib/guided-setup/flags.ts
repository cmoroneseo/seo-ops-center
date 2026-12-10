const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Server-only rollout settings. Both the master flag and client allowlist are required. */
export function guidedSetupEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.GUIDED_SETUP_ENABLED === 'true';
}

export function guidedSetupClientIds(env: NodeJS.ProcessEnv = process.env): string[] {
    return (env.GUIDED_SETUP_CLIENT_IDS ?? '')
        .split(',')
        .map(id => id.trim().toLowerCase())
        .filter(id => UUID.test(id));
}

export function guidedSetupEnabledForClient(clientId: string, env: NodeJS.ProcessEnv = process.env): boolean {
    return guidedSetupEnabled(env) && guidedSetupClientIds(env).includes(clientId.toLowerCase());
}
