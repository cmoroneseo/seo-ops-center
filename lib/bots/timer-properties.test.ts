import assert, { AssertionError } from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { knownFailure } from '../test-support/known-failure';
import {
    botTimerCloseOpen, botTimerDaySlicesFromStretches, botTimerMaxMs, closedRunningMs, hoursFromSeconds,
    timerRunningMs, trimTimerTime, type BotTimerStretch,
} from './timer';

const options = { seed: 20261129, numRuns: 100 };
const epoch = Date.parse('2026-11-17T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const duration = fc.integer({ min: 1, max: 3_600_000 });
const schedule = fc.array(fc.record({ active: duration, paused: duration }), { minLength: 1, maxLength: 12 });
const carry = fc.nat(7200);
const hours = (ms: number) => ms / 3_600_000;

function stretchesFor(intervals: { active: number; paused: number }[]): BotTimerStretch[] {
    let start = epoch;
    return intervals.map(({ active, paused }, index) => {
        const end = start + active;
        const stretch = { startedAt: iso(start), endedAt: iso(end), note: `Stretch ${index + 1}` };
        start = end + paused;
        return stretch;
    });
}

test('running time sums active stretches and legacy carry, skipping every paused gap', () => {
    fc.assert(fc.property(schedule, carry, duration, (intervals, carriedSeconds, openMs) => {
        const stretches = stretchesFor(intervals);
        const activeMs = intervals.reduce((sum, interval) => sum + interval.active, 0);
        const expected = activeMs + carriedSeconds * 1000;
        assert.equal(timerRunningMs({ stretches, carriedSeconds }), expected);

        const openStart = Date.parse(stretches.at(-1)!.endedAt) + intervals.at(-1)!.paused;
        const closed = botTimerCloseOpen({
            openStartedAt: iso(openStart), closedMs: expected, now: new Date(openStart + openMs), maxMs: null,
        });
        assert.deepEqual(closed, { capped: false, openEndedAt: iso(openStart + openMs), runningMs: expected + openMs });
    }), options);
});

test('closed running time is additive across any split in a schedule', () => {
    fc.assert(fc.property(schedule, fc.nat(), (intervals, partition) => {
        const stretches = stretchesFor(intervals);
        const index = partition % (stretches.length + 1);
        assert.equal(closedRunningMs(stretches),
            closedRunningMs(stretches.slice(0, index)) + closedRunningMs(stretches.slice(index)));
        assert.equal(closedRunningMs(stretches), intervals.reduce((sum, interval) => sum + interval.active, 0));
    }), options);
});

test('closing at the cap is uncapped and crossing it closes at the remaining budget', () => {
    fc.assert(fc.property(fc.nat(3_600_000), duration, duration, (closedMs, remaining, extra) => {
        const maxMs = closedMs + remaining;
        for (const elapsed of [Math.max(1, remaining - 1), remaining, remaining + extra]) {
            assert.deepEqual(botTimerCloseOpen({ openStartedAt: iso(epoch), closedMs, now: new Date(epoch + elapsed), maxMs }), {
                capped: elapsed > remaining,
                openEndedAt: iso(epoch + Math.min(elapsed, remaining)),
                runningMs: Math.min(closedMs + elapsed, maxMs),
            });
        }
    }), options);
});

test('a cap exhausted before an open stretch adds exactly one millisecond to the closed time', () => {
    fc.assert(fc.property(duration, fc.nat(20_000), duration, (maxMs, alreadyOver, elapsed) => {
        for (const closedMs of [maxMs, maxMs + alreadyOver]) {
            const now = new Date(epoch + elapsed);
            // The minimum positive segment adds 1 ms to closedMs, which might
            // itself already exceed maxMs. Without an open stretch no time is added.
            assert.deepEqual(botTimerCloseOpen({ openStartedAt: iso(epoch), closedMs, now, maxMs }), {
                capped: true, openEndedAt: iso(epoch + 1), runningMs: closedMs + 1,
            });
            assert.deepEqual(botTimerCloseOpen({ openStartedAt: null, closedMs, now, maxMs }), {
                capped: closedMs > maxMs, openEndedAt: null, runningMs: closedMs,
            });
        }
    }), options);
});

test('timer cap accepts only positive integer strings convertible to safe milliseconds', () => {
    const maxSeconds = Math.floor(Number.MAX_SAFE_INTEGER / 1000);
    const parse = (raw?: string) => botTimerMaxMs({ BOT_TIMER_MAX_SECONDS: raw });
    fc.assert(fc.property(fc.integer({ min: 1, max: maxSeconds }), seconds => {
        assert.equal(parse(` \t${seconds}\n`), seconds * 1000);
        for (const invalid of [`0${seconds}`, `-${seconds}`, `+${seconds}`, `${seconds}.0`,
            `${seconds}e0`, `${seconds}s`, `${seconds} ${seconds}`]) {
            assert.equal(parse(invalid), null, invalid);
        }
    }), options);
    for (const invalid of [undefined, '', ' ', '0', 'Infinity', '0x10', String(maxSeconds + 1), String(Number.MAX_SAFE_INTEGER + 1)]) {
        assert.equal(parse(invalid), null);
    }
    assert.equal(parse(String(maxSeconds)), maxSeconds * 1000);
});

test('trimming never adds running time and honors whole-second requests and the cap', () => {
    fc.assert(fc.property(schedule, carry, fc.nat(2_000_000), (intervals, carriedSeconds, target) => {
        const time = { stretches: stretchesFor(intervals), carriedSeconds };
        const total = timerRunningMs(time);
        const requestedMs = (target % Math.floor(total / 1000 + 1)) * 1000;
        if (requestedMs === 0) return; // A stop with hours asks for a positive duration.
        const trimmed = trimTimerTime(time, hours(requestedMs));
        assert.ok(trimmed);
        assert.equal(timerRunningMs(trimmed), requestedMs);
        assert.ok(timerRunningMs(trimmed) <= total);
        assert.equal(trimTimerTime(time, hours(total + 1)), null);
        assert.equal(trimTimerTime(time, hours(requestedMs), requestedMs - 1), null);
    }), options);
});

test('trim output stays within the original stretches and never overlaps', () => {
    // Invariant T9. The database has no non-overlap constraint. This checks
    // what the trim helper preserves when given valid, ordered stretches.
    fc.assert(fc.property(schedule, carry, duration, (intervals, carriedSeconds, target) => {
        const time = { stretches: stretchesFor(intervals), carriedSeconds };
        const total = timerRunningMs(time);
        const requested = Math.min(total, target);
        const trimmed = trimTimerTime(time, hours(requested));
        assert.ok(trimmed);
        const retainedMs = timerRunningMs(trimmed);
        assert.ok(retainedMs <= total);
        // Whole carried seconds can round up by 0.5 s. For requests under
        // 0.5 s the helper also has a one-second minimum when carry exists.
        const allowance = carriedSeconds === 0 ? 0 : Math.max(500, 1000 - requested);
        assert.ok(retainedMs <= requested + allowance);
        for (const [index, stretch] of trimmed.stretches.entries()) {
            const start = Date.parse(stretch.startedAt);
            const end = Date.parse(stretch.endedAt);
            assert.equal(start, Date.parse(time.stretches[index].startedAt));
            assert.equal(stretch.note, time.stretches[index].note);
            assert.ok(start < end && end <= Date.parse(time.stretches[index].endedAt));
            if (index > 0) assert.ok(Date.parse(trimmed.stretches[index - 1].endedAt) <= start);
        }
    }), options);
});

// Invariant T13, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
knownFailure('trimming legacy carried time stays at or below the requested duration', {
    invariant: 'T13',
    reason: 'a 1500 ms trim rounds the legacy carry to 2000 ms',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'trim stays within requested milliseconds'
        && error.actual === 2000 && error.expected === true,
}, () => {
    const requestedMs = 1500;
    const trimmed = trimTimerTime({ stretches: [], carriedSeconds: 8 }, hours(requestedMs));
    assert.ok(trimmed);
    const retainedMs = timerRunningMs(trimmed);
    assert.equal(retainedMs <= requestedMs ? true : retainedMs, true, 'trim stays within requested milliseconds');
});

test('Los Angeles slices conserve active seconds across midnight and both DST changes', () => {
    const boundaries = [
        { first: '2026-03-08T08:00:00Z', next: '2026-03-09T07:00:00Z', dates: ['2026-03-07', '2026-03-08', '2026-03-09'] },
        { first: '2026-11-01T07:00:00Z', next: '2026-11-02T08:00:00Z', dates: ['2026-10-31', '2026-11-01', '2026-11-02'] },
    ];
    fc.assert(fc.property(duration, duration, duration, carry, (before, gap, after, carriedSeconds) => {
        for (const { first, next, dates } of boundaries) {
            const midnight = Date.parse(first);
            const tomorrow = Date.parse(next);
            const split = midnight + 30 * 60_000;
            const stretches = [
                { startedAt: iso(midnight - before), endedAt: iso(split) },
                { startedAt: iso(split + gap), endedAt: iso(tomorrow + after) },
            ];
            const slices = botTimerDaySlicesFromStretches(stretches, 'America/Los_Angeles', { seconds: carriedSeconds, date: dates[0] });
            const expected = [before, tomorrow - midnight - gap, after];
            assert.deepEqual(slices.map(slice => slice.date), dates);
            assert.deepEqual(slices.map(slice => slice.seconds),
                expected.map((ms, index) => Math.round(ms / 1000) + (index === 0 ? carriedSeconds : 0)));
            const total = Math.round(expected.reduce((sum, ms) => sum + ms, 0) / 1000) + carriedSeconds;
            assert.ok(Math.abs(slices.reduce((sum, slice) => sum + slice.seconds, 0) - total) <= slices.length);
        }
    }), { ...options, numRuns: 30 });
});

test('seconds convert to the nearest hundredth of an hour away from exact half ties', () => {
    fc.assert(fc.property(fc.nat(100_000), fc.integer({ min: -17, max: 17 }), (hundredths, offset) => {
        // One hundredth of an hour is exactly 36 seconds, so this covers both
        // sides of every half-tie with an integer oracle.
        assert.equal(hoursFromSeconds(hundredths * 36 + offset), hundredths / 100);
    }), options);
    for (const seconds of [0, -1, NaN, Infinity]) assert.equal(hoursFromSeconds(seconds), 0);
    assert.equal(hoursFromSeconds(18), 0.01);
});

// Invariant T19, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
knownFailure('stored hours round exact half hundredths up', {
    invariant: 'T19',
    reason: '522 seconds loses its half tie when division precedes multiplication',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === '522 seconds rounds to 0.15 hours'
        && error.actual === 0.14 && error.expected === 0.15,
}, () => {
    assert.equal(hoursFromSeconds(522), 0.15, '522 seconds rounds to 0.15 hours');
});
