import { stationRouteFamily } from '../stations/paths.ts';

/** Bearer tokens minted for SEO bots. Not a Supabase key. */
export const BOT_KEY_PREFIX = 'seo_bot_';

export const BOT_CLIENTS_PATH = '/api/bots/clients';
export const BOT_TASKS_PATH = '/api/bots/tasks';
export const BOT_TASKS_COMPLETE_PATH = '/api/bots/tasks/complete';
export const BOT_TIMER_START_PATH = '/api/bots/timer/start';
export const BOT_TIMER_STOP_PATH = '/api/bots/timer/stop';
export const BOT_TIMER_PAUSE_PATH = '/api/bots/timer/pause';
export const BOT_TIMER_RESUME_PATH = '/api/bots/timer/resume';
export const BOT_TIME_LOGS_PATH = '/api/bots/time-logs';
export const BOT_APPROVALS_PATH = '/api/bots/approvals';
export const BOT_MOCKUPS_PATH = '/api/bots/mockups';
export const BOT_MOCKUPS_COMPLETE_PATH = '/api/bots/mockups/complete';
export const BOT_INTERNAL_REVIEW_PATH = '/api/bots/approvals/internal-link';

const BOT_TIME_PATHS = new Set([
    BOT_TIMER_START_PATH,
    BOT_TIMER_STOP_PATH,
    BOT_TIMER_PAUSE_PATH,
    BOT_TIMER_RESUME_PATH,
    BOT_TIME_LOGS_PATH,
]);

export function isBotTimePath(pathname: string): boolean {
    return BOT_TIME_PATHS.has(pathname);
}

const BOT_POST_PATHS = new Set([
    BOT_TASKS_PATH,
    BOT_TASKS_COMPLETE_PATH,
    ...BOT_TIME_PATHS,
    BOT_APPROVALS_PATH,
    BOT_INTERNAL_REVIEW_PATH,
    BOT_MOCKUPS_PATH,
    BOT_MOCKUPS_COMPLETE_PATH,
]);

export function bearerToken(authorization: string | null | undefined): string | null {
    if (!authorization) return null;
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    return match?.[1] ?? null;
}

export function isBotKeyToken(token: string | null | undefined): boolean {
    return Boolean(token && token.startsWith(BOT_KEY_PREFIX) && token.length > BOT_KEY_PREFIX.length);
}

export function isBotApprovalUpdateRoute(pathname: string, method: string): boolean {
    return method.toUpperCase() === 'PATCH'
        && pathname !== BOT_INTERNAL_REVIEW_PATH
        && /^\/api\/bots\/approvals\/[^/]+$/.test(pathname);
}

/**
 * A bot key may use the client lookup, station routes, and listed write routes.
 * Missing or non-bot credentials are ignored so session and cron auth keep working.
 */
export function botRequestDecision(input: {
    pathname: string;
    method: string;
    authorization: string | null | undefined;
}): 'allow' | 'forbid' | 'ignore' {
    if (!isBotKeyToken(bearerToken(input.authorization))) return 'ignore';
    const method = input.method.toUpperCase();
    if (stationRouteFamily(input.pathname, method) === 'bot') return 'allow';
    if (method === 'GET' && input.pathname === BOT_CLIENTS_PATH) return 'allow';
    if (method === 'POST' && BOT_POST_PATHS.has(input.pathname)) return 'allow';
    if (isBotApprovalUpdateRoute(input.pathname, method)) return 'allow';
    return 'forbid';
}
