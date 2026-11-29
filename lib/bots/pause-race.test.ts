import assert, { AssertionError } from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { knownFailure } from '../test-support/known-failure';
import type { BotDeps } from './handle';
import { liveBotDeps } from './live';
import { closedRunningMs, hoursFromSeconds, timerRunningMs } from './timer';

const t1 = '2026-11-17T18:00:00.000Z';
const earlyPause = '2026-11-17T18:00:42.000Z';
const firstPause = '2026-11-17T18:01:00.000Z';
const t2 = '2026-11-17T18:02:00.000Z';
const secondPause = '2026-11-17T18:02:30.500Z';
type Row = Record<string, unknown>;
type PauseInput = Parameters<BotDeps['pauseTimer']>[0];

function sameColumn(column: string, a: unknown, b: unknown) {
    if (column === 'timer_started_at' && typeof a === 'string' && typeof b === 'string') {
        return Date.parse(a) === Date.parse(b);
    }
    return a === b;
}

// The same in-memory query pattern as live-timer.test.ts, limited to timer reads,
// conditional updates and segment inserts. Reads return detached snapshots.
function timerWorld(carry = 0) {
    const row = {
        id: 'timer', organization_id: 'org', client_id: 'client', task_id: 'task',
        user_id: 'user', bot_key_id: 'bot', created_at: t1, status: 'in_progress',
        timer_started_at: t1 as string | null, elapsed_seconds: carry, hours: 0,
    };
    const segments: Row[] = [];
    const deps = liveBotDeps({
        admin: () => ({
            from(table: string) {
                let patch: Row = {};
                const conditions: ((candidate: Row) => boolean)[] = [];
                const query = {
                    select() { return this; },
                    update(values: Row) { patch = values; return this; },
                    eq(column: string, value: unknown) {
                        conditions.push(candidate => sameColumn(column, candidate[column], value));
                        return this;
                    },
                    not(column: string, operator: string, value: null) {
                        assert.equal(operator, 'is');
                        conditions.push(candidate => candidate[column] !== value);
                        return this;
                    },
                    order() { return this; },
                    limit() { return this; },
                    async maybeSingle() {
                        assert.equal(table, 'time_logs');
                        if (!conditions.every(matches => matches(row))) return { data: null, error: null };
                        Object.assign(row, patch);
                        return { data: structuredClone({ ...row, time_log_segments: segments }), error: null };
                    },
                    async insert(segment: Row) {
                        assert.equal(table, 'time_log_segments');
                        if (segments.some(existing => existing.id === segment.id)) return { error: { code: '23505' } };
                        segments.push({ ...segment });
                        return { error: null };
                    },
                };
                return query;
            },
        }) as never,
    });
    const storedSeconds = () => carry + Math.round(closedRunningMs(segments.map(segment => ({
        startedAt: String(segment.started_at),
        endedAt: String(segment.ended_at),
    }))) / 1000);
    return { row, deps, segments, storedSeconds };
}

function pauseInput(timer: PauseInput['timer'], endedAt: string): PauseInput {
    assert.ok(timer.startedAt);
    const stretch = { startedAt: timer.startedAt, endedAt, note: null };
    const runningMs = timerRunningMs({ carriedSeconds: timer.carriedSeconds ?? 0, stretches: [...timer.stretches, stretch] });
    const elapsedSeconds = Math.round(runningMs / 1000);
    return { timer, stretch, elapsedSeconds, hours: hoursFromSeconds(elapsedSeconds), description: 'Audit' };
}

async function pauseAndResume(deps: BotDeps) {
    const running = await deps.findRunningTimer('bot');
    assert.ok(running);
    assert.equal(running.startedAt, t1);
    const paused = await deps.pauseTimer(pauseInput(running, firstPause));
    assert.ok(paused);
    assert.equal(paused.startedAt, null);
    const resumed = await deps.resumeTimer({ timer: paused, startedAt: t2, openNote: 'Resumed audit' });
    assert.ok(resumed && resumed !== 'conflict');
    assert.equal(resumed.startedAt, t2);
    return resumed;
}

// Invariant T10 / S5, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
knownFailure('a late pause cannot close a newer resumed stretch or overwrite elapsed seconds', {
    invariant: 'T10 / S5',
    reason: 'the duplicate segment is ignored and the stale pause updates the resumed row by status alone',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'stale pause must preserve resumed state'
        && isDeepStrictEqual(error.actual, { status: 'paused', startedAt: null, elapsedSeconds: 59 }),
}, async () => {
    const { row, deps, segments, storedSeconds } = timerWorld(17);
    const snapshotA = await deps.findRunningTimer('bot');
    assert.ok(snapshotA);
    const pauseA = pauseInput(snapshotA, earlyPause);
    await pauseAndResume(deps); // B closes T1, then C opens T2.
    assert.equal(storedSeconds(), 77);
    assert.equal(row.elapsed_seconds, storedSeconds());
    assert.equal(row.timer_started_at, t2);

    await deps.pauseTimer(pauseA);
    assert.deepEqual(segments.map(segment => [segment.started_at, segment.ended_at]), [[t1, firstPause]]);
    assert.deepEqual({ status: row.status, startedAt: row.timer_started_at, elapsedSeconds: row.elapsed_seconds },
        { status: 'in_progress', startedAt: t2, elapsedSeconds: storedSeconds() }, 'stale pause must preserve resumed state');
});

test('sequential pause, resume and pause keep elapsed seconds equal to the rounded segment sum', async () => {
    const { row, deps, segments, storedSeconds } = timerWorld();
    const resumed = await pauseAndResume(deps);
    assert.equal(row.elapsed_seconds, storedSeconds());
    assert.ok(await deps.pauseTimer(pauseInput(resumed, secondPause)));
    assert.deepEqual(segments.map(segment => [segment.started_at, segment.ended_at]), [[t1, firstPause], [t2, secondPause]]);
    assert.equal(row.status, 'paused');
    assert.equal(row.timer_started_at, null);
    assert.equal(storedSeconds(), 91);
    assert.equal(row.elapsed_seconds, storedSeconds());
});
