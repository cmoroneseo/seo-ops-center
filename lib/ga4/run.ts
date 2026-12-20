import {
    GA4_LINK_DELAY_SECONDS, ga4CronStartSend, ga4QuotaDelaySeconds, monthRequestRange, nextBackfillMonth, nextGa4QueueSend,
    parseGa4QueueMessage, type Ga4QueueKind, type Ga4QueueMessage, type Ga4QueueSend,
} from './backfill';

export type { Ga4QueueKind };
import { ga4BackfillEnabled, ga4HistoryEnabled, ga4OrgAllowlist } from './flags';
import { missingEcommerceSchema } from './ecommerce';
import { resolveGa4KeyEvents } from './key-events';
import {
    GA4_AUTH_DELAY_SECONDS, GA4_BACKOFF_BASE_SECONDS, GA4_DAILY_COOLDOWN_SECONDS, GA4_DAILY_REPAIR_DAYS, GA4_EMPTY_DAY_LOOKBACK,
    addUtcDays, assembleGa4Days, dailyRepairDates, eachUtcDate,
    isolatedEmptyGa4Day, quotaPauseScope, utcDay, type Ga4DayCoverage, type Ga4DayWrite, type PropertyQuotaSnapshot,
} from './sync';

export class Ga4AuthError extends Error {
    readonly kind: 'reauth_required' | 'transient';

    constructor(message: string, kind: 'reauth_required' | 'transient') {
        super(message);
        this.name = 'Ga4AuthError';
        this.kind = kind;
    }
}

export interface Ga4ConnectedClient {
    clientId: string;
    propertyId: string;
}

export interface Ga4Job {
    id: string;
    organizationId: string;
    clientId: string;
    property: string;
    kind: Ga4QueueKind;
    leaseToken: string;
    attempts: number;
    cursorDate: string | null;
}

export type Ga4Property = Pick<Ga4Job, 'organizationId' | 'clientId' | 'property'>;

export interface Ga4Release {
    id: string;
    leaseToken: string;
    status: 'idle' | 'pending';
    availableAt: string;
    cursorDate?: string | null;
    lastError: string | null;
    /**
     * Claim increments attempts on every lease. A step that actually wrote
     * (or finished) clears the counter so the next failure starts at the base
     * backoff instead of a delay inflated by successful claims.
     */
    resetAttempts?: boolean;
}

/** Column patch for `ga4_sync_jobs`. A successful step sets `attempts` back to 0. */
export function ga4ReleaseUpdate(input: Ga4Release, updatedAt: string): Record<string, unknown> {
    const patch: Record<string, unknown> = {
        status: input.status,
        available_at: input.availableAt,
        lease_token: null,
        lease_until: null,
        last_error: input.lastError,
        updated_at: updatedAt,
    };
    if (input.cursorDate !== undefined) patch.cursor_date = input.cursorDate;
    if (input.resetAttempts) patch.attempts = 0;
    return patch;
}

export interface Ga4ReportBatch {
    totals: unknown;
    organic: unknown;
    events: unknown;
    landing: unknown;
}

export type Ga4ReadResult =
    | { ok: true; reports: Ga4ReportBatch; quota: PropertyQuotaSnapshot | null }
    | { ok: false; status: number; quota: PropertyQuotaSnapshot | null };

export interface Ga4Store {
    listConnected(organizationId: string): Promise<Ga4ConnectedClient[]>;
    enqueueDaily(organizationId: string, clientId: string): Promise<boolean>;
    enqueueBackfill(organizationId: string, clientId: string): Promise<boolean>;
    hasWork(kind: Ga4QueueKind): Promise<boolean>;
    claim(kind: Ga4QueueKind): Promise<Ga4Job | null>;
    release(input: Ga4Release): Promise<void>;
    overdueNonFinalDates(property: Ga4Property, before: string): Promise<string[]>;
    recentCoverage(property: Ga4Property, from: string, through: string): Promise<Ga4DayCoverage[]>;
    replaceDay(property: Ga4Property, fetchedAt: string, day: Ga4DayWrite): Promise<boolean>;
    keyEventOverride(property: Ga4Property): Promise<string[] | null>;
    markSynced(job: Ga4Job): Promise<void>;
    markReauth(job: Ga4Job): Promise<void>;
    markFailed(job: Ga4Job): Promise<void>;
}

export interface Ga4RunDeps {
    env: NodeJS.ProcessEnv;
    now: () => Date;
    newRunId: () => string;
    store: Ga4Store;
    publish: (message: Ga4QueueSend) => Promise<void>;
    getToken: (clientId: string, property: string) => Promise<{ token: string } | null>;
    listKeyEvents: (token: string, propertyId: string) => Promise<string[]>;
    syncEcommerce?: (job: Ga4Property, dates: string[], fetchedAt: string, token: string) => Promise<ReturnType<typeof quotaPauseScope> | 'retry'>;
    readRange: (input: {
        token: string;
        propertyId: string;
        start: string;
        end: string;
        keyEvents: string[] | null;
    }) => Promise<Ga4ReadResult>;
}

/** When every pending job is backed off, the chain re-polls this often. */
export const GA4_IDLE_POLL_SECONDS = GA4_BACKOFF_BASE_SECONDS;

export type Ga4CronResult =
    | { skipped: true; reason: 'flag_off' }
    | { error: string }
    | { daily: boolean; backfill: boolean };

function plus(now: Date, seconds: number): string {
    return new Date(now.getTime() + seconds * 1000).toISOString();
}

export async function runGa4Cron(deps: Ga4RunDeps): Promise<Ga4CronResult> {
    const organizations = ga4OrgAllowlist(deps.env);
    if (organizations.length === 0) return { skipped: true, reason: 'flag_off' };
    for (const organizationId of organizations) {
        if (!ga4HistoryEnabled(deps.env, organizationId)) continue;
        const clients = await deps.store.listConnected(organizationId);
        for (const client of clients) {
            await deps.store.enqueueDaily(organizationId, client.clientId);
            if (ga4BackfillEnabled(deps.env, organizationId)) {
                await deps.store.enqueueBackfill(organizationId, client.clientId);
            }
        }
    }
    const runId = deps.newRunId();
    let daily = false;
    let backfill = false;
    if (await deps.store.hasWork('daily')) {
        const message = ga4CronStartSend(deps.now(), runId, 'daily');
        if (message) {
            await deps.publish(message);
            daily = true;
        }
    }
    if (organizations.some(organizationId => ga4BackfillEnabled(deps.env, organizationId)) && await deps.store.hasWork('backfill')) {
        const message = ga4CronStartSend(deps.now(), runId, 'backfill');
        if (message) {
            await deps.publish(message);
            backfill = true;
        }
    }
    return { daily, backfill };
}

export async function syncGa4Days(
    deps: Pick<Ga4RunDeps, 'now' | 'store' | 'getToken' | 'listKeyEvents' | 'readRange' | 'syncEcommerce'>,
    job: Ga4Property,
    dates: string[],
): Promise<
    | { days: Ga4DayWrite[]; pause: ReturnType<typeof quotaPauseScope>; retryEcommerce?: true }
    | { paused: true }
    | { auth: Ga4AuthError }
    | { failed: true }
> {
    if (dates.length === 0) return { days: [], pause: null };
    let token: { token: string } | null;
    try {
        token = await deps.getToken(job.clientId, job.property);
    } catch (error) {
        if (error instanceof Ga4AuthError) return { auth: error };
        return { failed: true };
    }
    if (!token) return { auth: new Ga4AuthError('GA4 is not connected', 'reauth_required') };
    let listed: string[];
    try {
        listed = await deps.listKeyEvents(token.token, job.property);
    } catch (error) {
        if (error instanceof Ga4AuthError) return { auth: error };
        return { failed: true };
    }
    const keyEvents = resolveGa4KeyEvents(listed, await deps.store.keyEventOverride(job));
    const start = dates[0];
    const end = dates[dates.length - 1];
    if (!start || !end) return { failed: true };
    const fetchedAt = deps.now();
    let read: Ga4ReadResult;
    try {
        read = await deps.readRange({ token: token.token, propertyId: job.property, start, end, keyEvents });
    } catch (error) {
        if (error instanceof Ga4AuthError) return { auth: error };
        return { failed: true };
    }
    if (!read.ok) {
        if (read.status === 401 || read.status === 403) return { auth: new Ga4AuthError('GA4 authorization was rejected', 'reauth_required') };
        if (read.status === 429) return { paused: true };
        return { failed: true };
    }
    const days = assembleGa4Days({
        dates,
        now: fetchedAt,
        keyEvents,
        totals: read.reports.totals,
        organic: read.reports.organic,
        events: read.reports.events,
        landing: read.reports.landing,
    });
    const saved: string[] = [];
    for (const day of days) {
        if (await deps.store.replaceDay(job, fetchedAt.toISOString(), day)) saved.push(day.day);
    }
    let pause = quotaPauseScope(read.quota);
    if (!pause && saved.length && deps.syncEcommerce) {
        try {
            const result = await deps.syncEcommerce(job, saved, fetchedAt.toISOString(), token.token);
            // An interrupted paginated report needs the same range after backoff.
            // A completed report with low remaining tokens can advance normally.
            if (result === 'retry') return { days, pause: 'project', retryEcommerce: true };
            pause = result;
        } catch (error) {
            if (!missingEcommerceSchema(error)) console.warn('GA4 ecommerce sync unavailable');
        }
    }
    return { days, pause };
}

async function syncGa4Daily(deps: Ga4RunDeps, job: Ga4Job, now: Date): ReturnType<typeof syncGa4Days> {
    const regular = dailyRepairDates(now).reverse();
    const overdue = await deps.store.overdueNonFinalDates(job, regular[0]);
    let extra: string[];
    if (overdue.length) {
        // Keep the extra range short even if non-final days are months apart.
        const end = addUtcDays(overdue[0], GA4_DAILY_REPAIR_DAYS - 1);
        extra = overdue.filter(day => day <= end);
    } else {
        const from = addUtcDays(utcDay(now), -GA4_EMPTY_DAY_LOOKBACK - 1); // Include the oldest candidate's neighbor.
        const coverage = await deps.store.recentCoverage(job, from, regular[0]);
        const empty = isolatedEmptyGa4Day(coverage, regular[0]);
        extra = empty ? [empty] : [];
    }
    if (extra.length) {
        const repaired = await syncGa4Days(deps, job, extra);
        if (!('days' in repaired)) return repaired;
        if (repaired.pause) return { paused: true };
    }
    return syncGa4Days(deps, job, regular);
}

async function parkAuth(deps: Ga4RunDeps, job: Ga4Job, error: Ga4AuthError, now: Date): Promise<void> {
    if (error.kind === 'reauth_required') await deps.store.markReauth(job);
    await deps.store.release({
        id: job.id,
        leaseToken: job.leaseToken,
        status: error.kind === 'reauth_required' ? 'idle' : 'pending',
        availableAt: plus(now, error.kind === 'reauth_required' ? GA4_AUTH_DELAY_SECONDS : ga4QuotaDelaySeconds(job.attempts)),
        lastError: error.kind === 'reauth_required' ? 'reauth' : 'ga4_sync_failed',
    });
}

async function finishSuccess(deps: Ga4RunDeps, job: Ga4Job, availableAt: string, cursorDate?: string | null): Promise<void> {
    await deps.store.markSynced(job);
    await deps.store.release({
        id: job.id,
        leaseToken: job.leaseToken,
        status: 'idle',
        availableAt,
        lastError: null,
        resetAttempts: true,
        ...(cursorDate !== undefined ? { cursorDate } : {}),
    });
}

async function continueChain(deps: Ga4RunDeps, current: Ga4QueueMessage, delaySeconds: number): Promise<void> {
    const next = nextGa4QueueSend(current, delaySeconds);
    if (next && await deps.store.hasWork(current.kind)) await deps.publish(next);
}

export async function runGa4QueueMessage(message: unknown, deps: Ga4RunDeps): Promise<void> {
    const parsed = parseGa4QueueMessage(message);
    if (!parsed) return;
    if (ga4OrgAllowlist(deps.env).length === 0) return;
    if (parsed.kind === 'backfill' && !ga4OrgAllowlist(deps.env).some(organizationId => ga4BackfillEnabled(deps.env, organizationId))) return;
    const job = await deps.store.claim(parsed.kind);
    if (!job) {
        // Every remaining job is backed off (available_at in the future). Keep the
        // chain alive and poll again later instead of letting it die until the
        // next daily cron.
        await continueChain(deps, parsed, GA4_IDLE_POLL_SECONDS);
        return;
    }
    if (!ga4HistoryEnabled(deps.env, job.organizationId) || (parsed.kind === 'backfill' && !ga4BackfillEnabled(deps.env, job.organizationId))) {
        await deps.store.release({
            id: job.id,
            leaseToken: job.leaseToken,
            status: 'idle',
            availableAt: plus(deps.now(), GA4_AUTH_DELAY_SECONDS),
            lastError: null,
        });
        // Releasing this job must not end the chain while another property is still pending.
        await continueChain(deps, parsed, GA4_LINK_DELAY_SECONDS);
        return;
    }

    const now = deps.now();
    if (parsed.kind === 'daily') {
        const outcome = await syncGa4Daily(deps, job, now);
        if ('auth' in outcome) {
            await parkAuth(deps, job, outcome.auth, now);
            await continueChain(deps, parsed, GA4_LINK_DELAY_SECONDS);
            return;
        }
        if ('failed' in outcome) {
            await deps.store.markFailed(job);
            await deps.store.release({
                id: job.id, leaseToken: job.leaseToken, status: 'pending',
                availableAt: plus(now, ga4QuotaDelaySeconds(job.attempts)), lastError: 'ga4_sync_failed',
            });
            // One property failing must not end the chain for every other property.
            await continueChain(deps, parsed, GA4_LINK_DELAY_SECONDS);
            return;
        }
        if ('paused' in outcome || outcome.retryEcommerce) {
            await deps.store.release({
                id: job.id, leaseToken: job.leaseToken, status: 'pending',
                availableAt: plus(now, ga4QuotaDelaySeconds(job.attempts)), lastError: 'quota',
            });
            await continueChain(deps, parsed, ga4QuotaDelaySeconds(job.attempts));
            return;
        }
        await finishSuccess(deps, job, plus(now, GA4_DAILY_COOLDOWN_SECONDS));
        await continueChain(deps, parsed, outcome.pause ? ga4QuotaDelaySeconds(job.attempts) : GA4_LINK_DELAY_SECONDS);
        return;
    }

    const month = nextBackfillMonth(job.cursorDate, now);
    if (!month) {
        await finishSuccess(deps, job, now.toISOString(), job.cursorDate);
        await continueChain(deps, parsed, GA4_LINK_DELAY_SECONDS);
        return;
    }
    const range = monthRequestRange(month, now);
    if (!range) {
        await deps.store.release({
            id: job.id, leaseToken: job.leaseToken, status: 'pending',
            availableAt: now.toISOString(), cursorDate: month, lastError: null,
        });
        await continueChain(deps, parsed, GA4_LINK_DELAY_SECONDS);
        return;
    }
    const outcome = await syncGa4Days(deps, job, eachUtcDate(range.start, range.end));
    if ('auth' in outcome) {
        await parkAuth(deps, job, outcome.auth, now);
        await continueChain(deps, parsed, GA4_LINK_DELAY_SECONDS);
        return;
    }
    if ('failed' in outcome) {
        await deps.store.markFailed(job);
        await deps.store.release({
            id: job.id, leaseToken: job.leaseToken, status: 'pending',
            availableAt: plus(now, ga4QuotaDelaySeconds(job.attempts)), lastError: 'ga4_sync_failed',
        });
        await continueChain(deps, parsed, GA4_LINK_DELAY_SECONDS);
        return;
    }
    if ('paused' in outcome || outcome.retryEcommerce) {
        await deps.store.release({
            id: job.id, leaseToken: job.leaseToken, status: 'pending',
            availableAt: plus(now, ga4QuotaDelaySeconds(job.attempts)), lastError: 'quota',
        });
        await continueChain(deps, parsed, ga4QuotaDelaySeconds(job.attempts));
        return;
    }
    const next = nextBackfillMonth(month, now);
    const pause = outcome.pause != null;
    await deps.store.markSynced(job);
    await deps.store.release({
        id: job.id,
        leaseToken: job.leaseToken,
        status: next ? 'pending' : 'idle',
        availableAt: pause
            ? plus(now, ga4QuotaDelaySeconds(job.attempts))
            : (next ? now.toISOString() : plus(now, GA4_DAILY_COOLDOWN_SECONDS)),
        cursorDate: month,
        lastError: pause ? 'quota' : null,
        resetAttempts: true,
    });
    await continueChain(deps, parsed, pause ? ga4QuotaDelaySeconds(job.attempts) : GA4_LINK_DELAY_SECONDS);
}
