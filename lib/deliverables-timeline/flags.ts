export function deliverablesTimelineEnabled(env = process.env): boolean {
    return env.DELIVERABLES_TIMELINE_ENABLED === 'true';
}

export function isDeliverablesTimelineEnabledFor(clientId: string, env = process.env): boolean {
    return deliverablesTimelineEnabled(env)
        && (env.DELIVERABLES_TIMELINE_CLIENT_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean).includes(clientId);
}

// The one-time writer does not inherit the read-only History rollout.
export function deliverablesTimelineImportEnabled(env = process.env): boolean {
    return env.DELIVERABLES_TIMELINE_IMPORT_ENABLED === 'true';
}
