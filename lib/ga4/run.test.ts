import test from 'node:test';
import assert from 'node:assert/strict';
import { backfillMonthStarts } from './backfill.ts';
import { GA4_HISTORY_SANDBOX_ORG_ID } from './flags.ts';
import { Ga4AuthError, ga4ReleaseUpdate, runGa4Cron, runGa4QueueMessage, type Ga4Job, type Ga4QueueKind, type Ga4QueueSend, type Ga4Release, type Ga4RunDeps, type Ga4Store } from './run.ts';
import type { Ga4DayCoverage, Ga4DayWrite } from './sync.ts';

const ORG = GA4_HISTORY_SANDBOX_ORG_ID;
const RUN = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-10-15T11:00:00Z');

function onEnv(backfill = false): NodeJS.ProcessEnv {
    return {
        GA4_HISTORY_ENABLED: 'true',
        GA4_BACKFILL_ENABLED: backfill ? 'true' : 'false',
        GA4_ORG_IDS: ORG,
    } as NodeJS.ProcessEnv;
}

function memoryStore(seed: { daily?: boolean; backfill?: boolean; nonFinalDates?: string[]; coverage?: Ga4DayCoverage[] } = {}): Ga4Store & {
    days: Ga4DayWrite[];
    releases: Ga4Release[];
    reauths: number;
    claimed: Ga4QueueKind[];
} {
    const jobs: Record<Ga4QueueKind, boolean> = { daily: Boolean(seed.daily), backfill: Boolean(seed.backfill) };
    const state = {
        days: [] as Ga4DayWrite[],
        releases: [] as Ga4Release[],
        reauths: 0,
        claimed: [] as Ga4QueueKind[],
    };
    const job = (kind: Ga4QueueKind): Ga4Job => ({
        id: kind, organizationId: ORG, clientId: '33333333-3333-4333-8333-333333333333',
        property: 'properties/1', kind, leaseToken: 'lease', attempts: 1, cursorDate: kind === 'backfill' ? null : null,
    });
    const store: Ga4Store & typeof state = {
        ...state,
        async listConnected() { return [{ clientId: job('daily').clientId, propertyId: 'properties/1' }]; },
        async enqueueDaily() { jobs.daily = true; return true; },
        async enqueueBackfill() { jobs.backfill = true; return true; },
        async hasWork(kind) { return jobs[kind]; },
        async claim(kind) {
            if (!jobs[kind]) return null;
            store.claimed.push(kind);
            jobs[kind] = false;
            return job(kind);
        },
        async release(input) {
            store.releases.push(input);
            jobs[input.id as Ga4QueueKind] = input.status === 'pending';
        },
        async overdueNonFinalDates(_job, before) {
            return (seed.nonFinalDates ?? []).filter(day => day < before);
        },
        async recentCoverage() { return seed.coverage ?? []; },
        async replaceDay(_job, fetchedAt, day) {
            store.days.push(day);
            const snapshot = seed.coverage?.find(row => row.day === day.day);
            if (snapshot) {
                snapshot.fetched_at = fetchedAt;
                snapshot.is_final = day.isFinal;
                snapshot.row_count = day.landingPages.length;
            }
            return true;
        },
        async keyEventOverride() { return null; },
        async markSynced() { return undefined; },
        async markReauth() { store.reauths += 1; },
        async markFailed() { return undefined; },
    };
    return store;
}

function deps(store: Ga4Store, extra: Partial<Ga4RunDeps> = {}): Ga4RunDeps & { sent: Ga4QueueSend[] } {
    const sent: Ga4QueueSend[] = [];
    return {
        sent,
        env: onEnv(true),
        now: () => NOW,
        newRunId: () => RUN,
        store,
        publish: async message => { sent.push(message); },
        getToken: async () => ({ token: 'token' }),
        listKeyEvents: async () => ['purchase'],
        readRange: async () => ({
            ok: true,
            reports: { totals: { rows: [] }, organic: { rows: [] }, events: { rows: [] }, landing: { rows: [] } },
            quota: { tokensPerHour: { consumed: 1, remaining: 39999 } },
        }),
        ...extra,
    };
}

test('flags off skips the cron without publishing', async () => {
    const store = memoryStore();
    const ran = deps(store, { env: {} as NodeJS.ProcessEnv });
    assert.deepEqual(await runGa4Cron(ran), { skipped: true, reason: 'flag_off' });
    assert.equal(ran.sent.length, 0);
});

test('the nightly cron publishes one daily chain and one backfill chain', async () => {
    const store = memoryStore();
    const ran = deps(store);
    const result = await runGa4Cron(ran);
    assert.deepEqual(result, { daily: true, backfill: true });
    assert.deepEqual(ran.sent.map(message => message.kind), ['daily', 'backfill']);
    assert.equal(ran.sent[0]?.idempotencyKey, `ga4-backfill:2026-10-15:${RUN}:daily:1`);
    assert.equal(ran.sent[1]?.idempotencyKey, `ga4-backfill:2026-10-15:${RUN}:backfill:1`);
});

test('a daily message writes three zero days when reports succeed with no rows, and leaves yesterday open', async () => {
    const store = memoryStore({ daily: true });
    const ran = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, ran);
    assert.deepEqual(store.days.map(day => day.day), ['2026-10-12', '2026-10-13', '2026-10-14']);
    assert.equal(store.days[0]?.isFinal, true);
    assert.equal(store.days[2]?.isFinal, false);
    for (const day of store.days) {
        assert.equal(day.daily.sessions, 0);
        assert.equal(day.daily.organic_sessions, 0);
        assert.equal(day.daily.key_events, 0);
        assert.deepEqual(day.daily.total_key_events_by_name, { purchase: 0 });
    }
    assert.equal(store.releases[0]?.status, 'idle');
    assert.equal(store.reauths, 0);
});

test('the daily worker repairs older non-final days in a bounded batch before its regular pull', async () => {
    const store = memoryStore({ daily: true, nonFinalDates: ['2026-09-21', '2026-09-23', '2026-10-10', '2026-10-12', '2026-10-13'] });
    const ran = deps(store);
    const ranges: string[][] = [];
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, deps(store, {
        async readRange(input) {
            ranges.push([input.start, input.end]);
            return ran.readRange(input);
        },
    }));
    assert.deepEqual(ranges, [['2026-09-21', '2026-09-23'], ['2026-10-12', '2026-10-14']]);
    assert.deepEqual(store.days.map(day => [day.day, day.isFinal]), [
        ['2026-09-21', true], ['2026-09-23', true], ['2026-10-12', true],
        ['2026-10-13', false], ['2026-10-14', false],
    ]);
});

test('a rejected historical write leaves the daily job idle even when the stored day is still non-final', async () => {
    const repairDate = '2026-09-21';
    const store = memoryStore({ daily: true, nonFinalDates: [repairDate] });
    const replaceDay = store.replaceDay;
    let attempts = 0;
    store.replaceDay = async (job, fetchedAt, day) => {
        if (day.day !== repairDate) return replaceDay(job, fetchedAt, day);
        attempts += 1;
        return false; // The database can reject a write when it already has a newer snapshot.
    };
    const ran = deps(store);
    const message = { runId: RUN, chain: 1, kind: 'daily' };

    await runGa4QueueMessage(message, ran);
    await runGa4QueueMessage(message, ran);

    assert.equal(attempts, 1);
    assert.deepEqual(store.releases.map(({ status, availableAt }) => [status, availableAt]), [['idle', '2026-10-16T07:00:00.000Z']]);
    assert.deepEqual(ran.sent, []);
});

test('the daily worker retries an isolated empty final day once, leaving recurring zeros alone', async () => {
    const coverage: Ga4DayCoverage[] = [3, 4, 5, 6, 7, 8, 9, 10].map(day => ({
        day: `2026-10-${String(day).padStart(2, '0')}`, is_final: true,
        fetched_at: `2026-10-${String(day + 3).padStart(2, '0')}T11:00:00Z`,
        row_count: [4, 5, 8].includes(day) ? 0 : 2,
    }));
    const store = memoryStore({ daily: true, coverage });
    const ran = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, ran);
    assert.deepEqual(store.days.map(day => day.day), ['2026-10-08', '2026-10-12', '2026-10-13', '2026-10-14']);
    assert.deepEqual(ran.sent, []);

    await store.enqueueDaily(ORG, 'client');
    store.days.length = 0;
    const nextDaily = deps(store, { now: () => new Date('2026-10-16T11:00:00Z') });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, nextDaily);
    assert.deepEqual(store.days.map(day => day.day), ['2026-10-13', '2026-10-14', '2026-10-15']);
});

test('HTTP 429 writes nothing and the next message waits out the backoff', async () => {
    const store = memoryStore({ daily: true, backfill: false });
    store.hasWork = async () => true;
    const ran = deps(store, { readRange: async () => ({ ok: false, status: 429, quota: null }) });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, ran);
    assert.equal(store.days.length, 0);
    assert.equal(store.releases[0]?.lastError, 'quota');
    assert.equal(store.releases[0]?.status, 'pending');
    assert.equal(ran.sent[0]?.delaySeconds, 15 * 60);
});

test('under 20 percent hourly tokens the saved month is kept and the chain waits', async () => {
    const store = memoryStore({ backfill: true });
    const ran = deps(store, {
        readRange: async () => ({
            ok: true,
            reports: { totals: { rows: [] }, organic: { rows: [] }, events: { rows: [] }, landing: { rows: [] } },
            quota: { tokensPerHour: { consumed: 39000, remaining: 1000 } },
        }),
    });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'backfill' }, ran);
    assert.equal(store.days.length, 14);
    assert.equal(store.days.every(day => day.daily.sessions === 0), true);
    assert.equal(store.releases[0]?.cursorDate, '2026-10-01');
    assert.equal(store.releases[0]?.status, 'pending');
    assert.equal(store.releases[0]?.lastError, 'quota');
    assert.equal(ran.sent[0]?.delaySeconds, 15 * 60);
    assert.equal(ran.sent[0]?.kind, 'backfill');
});

test('a revoked token becomes reauth and does not write a day', async () => {
    const store = memoryStore({ daily: true });
    const ran = deps(store, { getToken: async () => { throw new Ga4AuthError('expired', 'reauth_required'); } });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, ran);
    assert.equal(store.days.length, 0);
    assert.equal(store.reauths, 1);
    assert.equal(store.releases[0]?.lastError, 'reauth');
});

test('the next backfill message walks one month older and a finished cursor stops', async () => {
    const store = memoryStore({ backfill: true });
    let cursor: string | null = '2026-10-01';
    store.claim = async kind => {
        if (kind !== 'backfill') return null;
        return {
            id: 'backfill', organizationId: ORG, clientId: '33333333-3333-4333-8333-333333333333',
            property: 'properties/1', kind, leaseToken: 'lease', attempts: 1, cursorDate: cursor,
        };
    };
    store.release = async input => { cursor = input.cursorDate ?? cursor; store.releases.push(input); };
    const ran = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 2, kind: 'backfill' }, ran);
    assert.equal(store.days[0]?.day, '2026-09-01');
    assert.equal(store.days.at(-1)?.day, '2026-09-30');
    assert.equal(store.releases[0]?.cursorDate, '2026-09-01');
    assert.equal(new Set(store.days.map(day => day.day)).size, store.days.length);
});

test('a failed backfill property still publishes the next chain link', async () => {
    const store = memoryStore({ backfill: true });
    const base = deps(store, { readRange: async () => ({ ok: false, status: 500, quota: null }) });
    const others = store.hasWork;
    store.hasWork = async kind => kind === 'backfill' ? true : others(kind);
    await runGa4QueueMessage({ runId: RUN, chain: 3, kind: 'backfill' }, base);
    assert.equal(store.releases.at(-1)?.lastError, 'ga4_sync_failed');
    assert.equal(base.sent.length, 1);
    assert.equal(base.sent[0]?.chain, 4);
    assert.equal(base.sent[0]?.kind, 'backfill');
});

test('a failed daily property still publishes the next chain link', async () => {
    const store = memoryStore({ daily: true });
    const base = deps(store, { readRange: async () => ({ ok: false, status: 500, quota: null }) });
    store.hasWork = async () => true;
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, base);
    assert.equal(base.sent.length, 1);
    assert.equal(base.sent[0]?.chain, 2);
});

test('a transient auth error still publishes the next chain link', async () => {
    const store = memoryStore({ backfill: true });
    const base = deps(store, { getToken: async () => { throw new Ga4AuthError('blip', 'transient'); } });
    store.hasWork = async () => true;
    await runGa4QueueMessage({ runId: RUN, chain: 2, kind: 'backfill' }, base);
    assert.equal(base.sent.length, 1);
    assert.equal(base.sent[0]?.chain, 3);
});

test('when every pending job is backed off the chain re-polls instead of dying', async () => {
    const store = memoryStore({});
    store.hasWork = async () => true;
    store.claim = async () => null;
    const base = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 5, kind: 'backfill' }, base);
    assert.equal(base.sent.length, 1);
    assert.equal(base.sent[0]?.chain, 6);
    assert.equal(base.sent[0]?.delaySeconds, 15 * 60);
});

test('when no work remains the chain stops', async () => {
    const store = memoryStore({});
    const base = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 5, kind: 'backfill' }, base);
    assert.equal(base.sent.length, 0);
});

function backfillJob(id: string, cursorDate: string | null): Ga4Job {
    return {
        id, organizationId: ORG, clientId: '33333333-3333-4333-8333-333333333333',
        property: 'properties/1', kind: 'backfill', leaseToken: 'lease', attempts: 1, cursorDate,
    };
}

test('finishing the last month of one property publishes the next link while another job is pending', async () => {
    const months = backfillMonthStarts(NOW);
    const oldest = months[months.length - 1];
    const secondOldest = months[months.length - 2];
    assert.equal(secondOldest, '2025-08-01');
    assert.equal(oldest, '2025-07-01');
    const pending = new Set(['a', 'b']);
    const store = memoryStore({ backfill: true });
    store.claim = async kind => {
        if (kind !== 'backfill' || !pending.has('a')) return null;
        pending.delete('a');
        return backfillJob('a', secondOldest!);
    };
    store.release = async input => {
        store.releases.push(input);
        if (input.status === 'pending') pending.add(input.id);
    };
    store.hasWork = async kind => kind === 'backfill' && pending.size > 0;
    const ran = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 4, kind: 'backfill' }, ran);
    assert.equal(store.releases[0]?.cursorDate, oldest);
    assert.equal(store.releases[0]?.status, 'idle');
    assert.equal(pending.has('b'), true);
    assert.equal(ran.sent.length, 1);
    assert.equal(ran.sent[0]?.chain, 5);
    assert.equal(ran.sent[0]?.kind, 'backfill');
});

test('finishing the last backfill month publishes nothing when no work remains', async () => {
    const months = backfillMonthStarts(NOW);
    const secondOldest = months[months.length - 2];
    const store = memoryStore({ backfill: true });
    store.claim = async kind => kind === 'backfill' ? backfillJob('a', secondOldest!) : null;
    store.hasWork = async () => false;
    const ran = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 4, kind: 'backfill' }, ran);
    assert.equal(store.releases[0]?.status, 'idle');
    assert.equal(store.releases[0]?.cursorDate, months[months.length - 1]);
    assert.equal(ran.sent.length, 0);
});

test('a finished backfill cursor still publishes when another job is pending', async () => {
    const months = backfillMonthStarts(NOW);
    const oldest = months[months.length - 1];
    const store = memoryStore({ backfill: true });
    store.claim = async kind => kind === 'backfill' ? backfillJob('a', oldest!) : null;
    store.hasWork = async () => true;
    const ran = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 6, kind: 'backfill' }, ran);
    assert.equal(store.days.length, 0);
    assert.equal(store.releases[0]?.status, 'idle');
    assert.equal(store.releases[0]?.cursorDate, oldest);
    assert.equal(ran.sent.length, 1);
    assert.equal(ran.sent[0]?.chain, 7);
    assert.equal(ran.sent[0]?.delaySeconds, 20);
});

test('releasing a flag-off backfill job still publishes when other work is pending', async () => {
    const store = memoryStore({ backfill: true });
    store.claim = async kind => kind === 'backfill'
        ? { ...backfillJob('a', null), organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
        : null;
    store.hasWork = async () => true;
    const ran = deps(store);
    await runGa4QueueMessage({ runId: RUN, chain: 2, kind: 'backfill' }, ran);
    assert.equal(store.days.length, 0);
    assert.equal(store.releases[0]?.status, 'idle');
    assert.equal(ran.sent.length, 1);
    assert.equal(ran.sent[0]?.chain, 3);
});

test('a successful step resets attempts so the next backoff is not inflated', async () => {
    const updatedAt = NOW.toISOString();
    const daily = memoryStore({ daily: true });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, deps(daily));
    const dailyRelease = daily.releases[0];
    assert.equal(dailyRelease?.resetAttempts, true);
    assert.equal(ga4ReleaseUpdate(dailyRelease!, updatedAt).attempts, 0);

    const month = memoryStore({ backfill: true });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'backfill' }, deps(month));
    const monthRelease = month.releases[0];
    assert.equal(monthRelease?.resetAttempts, true);
    assert.equal(monthRelease?.status, 'pending');
    assert.equal(ga4ReleaseUpdate(monthRelease!, updatedAt).attempts, 0);

    const lowQuota = memoryStore({ backfill: true });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'backfill' }, deps(lowQuota, {
        readRange: async () => ({
            ok: true,
            reports: { totals: { rows: [] }, organic: { rows: [] }, events: { rows: [] }, landing: { rows: [] } },
            quota: { tokensPerHour: { consumed: 39000, remaining: 1000 } },
        }),
    }));
    const pausedRelease = lowQuota.releases[0];
    assert.equal(pausedRelease?.lastError, 'quota');
    assert.equal(pausedRelease?.resetAttempts, true);
    assert.equal(ga4ReleaseUpdate(pausedRelease!, updatedAt).attempts, 0);

    const failed = memoryStore({ daily: true });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, deps(failed, {
        readRange: async () => ({ ok: false, status: 500, quota: null }),
    }));
    const failedRelease = failed.releases[0];
    assert.equal(failedRelease?.resetAttempts, undefined);
    assert.equal(Object.hasOwn(ga4ReleaseUpdate(failedRelease!, updatedAt), 'attempts'), false);

    const rateLimited = memoryStore({ daily: true });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, deps(rateLimited, {
        readRange: async () => ({ ok: false, status: 429, quota: null }),
    }));
    assert.equal(rateLimited.releases[0]?.resetAttempts, undefined);
    assert.equal(Object.hasOwn(ga4ReleaseUpdate(rateLimited.releases[0]!, updatedAt), 'attempts'), false);
});

test('daily and backfill ecommerce runs after accepted normal writes, with missing migrations isolated', async t => {
    const warnings = t.mock.method(console, 'warn', () => {});
    for (const kind of ['daily', 'backfill'] as const) {
        for (const code of ['42P01', '42703', 'PGRST205', 'PGRST204']) {
            const store = memoryStore({ [kind]: true });
            const replace = store.replaceDay;
            store.replaceDay = async (job, fetchedAt, day) =>
                day.day === '2026-10-13' ? false : replace(job, fetchedAt, day);
            const calls: string[][] = [];
            const ran = deps(store, { async syncEcommerce(_job, dates) {
                calls.push([...dates], store.days.map(row => row.day));
                throw { code };
            } });
            await runGa4QueueMessage({ runId: RUN, chain: 1, kind }, ran);
            assert.equal(calls.length, 2);
            assert.deepEqual(calls[0], calls[1]);
            assert.equal(calls[0].length, kind === 'daily' ? 2 : 13);
            assert.ok(!calls[0].includes('2026-10-13'));
            assert.equal(store.releases[0].lastError, null);
        }
    }
    assert.equal(warnings.mock.calls.length, 0);
    const store = memoryStore({ daily: true });
    await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'daily' }, deps(store, {
        async syncEcommerce() { throw new Error('sensitive upstream data'); },
    }));
    assert.equal(store.days.length, 3);
    assert.equal(store.releases[0].lastError, null);
    assert.deepEqual(warnings.mock.calls[0].arguments, ['GA4 ecommerce sync unavailable']);
});

test('an interrupted ecommerce report backs off without advancing the month or losing base writes', async () => {
    for (const result of ['retry', 'project'] as const) {
        const store = memoryStore({ backfill: true });
        const ran = deps(store, { syncEcommerce: async () => result });
        await runGa4QueueMessage({ runId: RUN, chain: 1, kind: 'backfill' }, ran);
        assert.equal(store.days.length, 14);
        assert.equal(store.releases[0].cursorDate, result === 'retry' ? undefined : '2026-10-01');
        assert.equal(store.releases[0].lastError, 'quota');
        assert.equal(store.releases[0].status, 'pending');
        assert.equal(ran.sent[0].delaySeconds, 900);
    }
});
