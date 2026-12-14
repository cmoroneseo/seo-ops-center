/** Search events (Google updates and team notes). Server-only, defaults off. */
export function searchEventsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.SEARCH_EVENTS_ENABLED === 'true';
}
