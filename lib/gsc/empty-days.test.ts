import test from 'node:test';
import assert from 'node:assert/strict';
import {
    backgroundHistoryDates, planEmptyFinalDays, EMPTY_REPULL_DAYS_PER_CLAIM, EMPTY_REPULL_DONE,
    EMPTY_WEEKLY_DAYS_PER_CLAIM, type EmptyCheckDay,
} from './background';

const now = new Date('2026-12-15T18:00:00Z');
const dates = backgroundHistoryDates(now, 486);
const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
const day = (data_date: string, has_facts: boolean, imported_at = '2026-12-10T00:00:00Z', is_incomplete = false): EmptyCheckDay =>
    ({ data_date, imported_at, is_incomplete, has_facts });

/** Stored days: `filled` indexes have facts, every other stored index is an empty final day. */
function stored(filled: number[], importedAt = '2026-12-10T00:00:00Z'): EmptyCheckDay[] {
    return dates.map((date, index) => day(date, filled.includes(index), importedAt));
}

/** Runs claims until the pass reports done, as the worker does across claims and runs. */
function runPass(existing: EmptyCheckDay[], cursor: string | null = null) {
    const pulled: string[] = [];
    const claims: number[] = [];
    for (let guard = 0; guard < 100; guard++) {
        const plan = planEmptyFinalDays(dates, existing, now, cursor);
        claims.push(plan.dates.length);
        pulled.push(...plan.dates);
        for (const date of plan.dates) {
            const row = existing.find(item => item.data_date === date)!;
            row.imported_at = now.toISOString();
        }
        cursor = plan.cursor;
        if (!plan.remaining) return { pulled, claims, cursor };
    }
    throw new Error('pass did not finish');
}

test('newly stored facts start a pass that re-queues every empty final day, including days older than 90', () => {
    const existing = stored([0, 1, 2, 3, 4, 5, 6]);
    const first = planEmptyFinalDays(dates, existing, now, null);
    assert.equal(first.mode, 'pass');
    assert.equal(first.dates.length, EMPTY_REPULL_DAYS_PER_CLAIM);
    assert.equal(first.remaining, true);
    // Oldest first.
    assert.equal(first.dates[0], dates.at(-1));

    const { pulled, claims, cursor } = runPass(existing);
    const expected = dates.filter((_, index) => index > 6 && dates[index] <= dates[3]);
    assert.deepEqual([...pulled].sort(), [...expected].sort());
    assert.equal(new Set(pulled).size, pulled.length);
    assert.ok(pulled.includes(dates[120]), 'a day older than 90 days is re-pulled');
    assert.ok(claims.every(count => count <= EMPTY_REPULL_DAYS_PER_CLAIM));
    assert.equal(cursor, EMPTY_REPULL_DONE);
});

test('no empty day is re-queued while every stored day is still empty', () => {
    const existing = stored([]);
    assert.deepEqual(planEmptyFinalDays(dates, existing, now, null), { dates: [], cursor: null, remaining: false, mode: 'none' });
    assert.deepEqual(planEmptyFinalDays(dates, existing, now, EMPTY_REPULL_DONE).dates, []);
});

test('the pass cap spills the rest to later claims, and a stopped claim resumes at the same day', () => {
    const existing = stored([4]);
    const first = planEmptyFinalDays(dates, existing, now, null);
    assert.equal(first.dates.length, EMPTY_REPULL_DAYS_PER_CLAIM);
    assert.equal(first.remaining, true);
    const second = planEmptyFinalDays(dates, existing, now, first.cursor);
    assert.equal(second.dates[0], dates[dates.length - 1 - EMPTY_REPULL_DAYS_PER_CLAIM]);
    assert.ok(!second.dates.some(date => first.dates.includes(date)));

    // A claim that ran out of time keeps its previous cursor, so nothing is skipped.
    const resumed = planEmptyFinalDays(dates, existing, now, null);
    assert.deepEqual(resumed.dates, first.dates);
});

test('days already fetched in the same claim are not fetched twice', () => {
    const existing = stored([4]);
    const plan = planEmptyFinalDays(dates, existing, now, null, [dates.at(-1)!]);
    assert.ok(!plan.dates.includes(dates.at(-1)!));
    assert.equal(plan.dates.length, EMPTY_REPULL_DAYS_PER_CLAIM);
});

test('after the pass, isolated empty days are re-checked weekly, a couple per claim, oldest import first', () => {
    const existing = stored(dates.map((_, index) => index).filter(index => ![20, 150, 300].includes(index)));
    existing[150].imported_at = '2026-12-01T00:00:00Z';
    existing[300].imported_at = '2026-11-20T00:00:00Z';
    existing[20].imported_at = weekAgo;
    const plan = planEmptyFinalDays(dates, existing, now, EMPTY_REPULL_DONE);
    assert.equal(plan.mode, 'weekly');
    assert.equal(plan.remaining, false);
    assert.deepEqual(plan.dates, [dates[300], dates[150]]);
    assert.equal(plan.dates.length, EMPTY_WEEKLY_DAYS_PER_CLAIM);

    // Re-checked within 7 days: skipped.
    existing[300].imported_at = new Date(now.getTime() - 6 * 86400000).toISOString();
    existing[150].imported_at = now.toISOString();
    assert.deepEqual(planEmptyFinalDays(dates, existing, now, EMPTY_REPULL_DONE).dates, [dates[20]]);
    existing[20].imported_at = new Date(Date.parse(weekAgo) + 1000).toISOString();
    assert.deepEqual(planEmptyFinalDays(dates, existing, now, EMPTY_REPULL_DONE).dates, []);
});

test('a day drops out of repair once it has facts, and a client whose days are all filled queues nothing', () => {
    const existing = stored(dates.map((_, index) => index));
    assert.deepEqual(planEmptyFinalDays(dates, existing, now, null).dates, []);
    assert.deepEqual(planEmptyFinalDays(dates, existing, now, EMPTY_REPULL_DONE).dates, []);

    const mixed = stored(dates.map((_, index) => index).filter(index => index !== 200));
    const pass = runPass(mixed);
    assert.deepEqual(pass.pulled, [dates[200]]);
    mixed[200].has_facts = true;
    assert.deepEqual(planEmptyFinalDays(dates, mixed, now, EMPTY_REPULL_DONE).dates, []);
});

test('incomplete empty days are left to the normal final-day refresh', () => {
    const existing = stored([6]);
    for (const index of [0, 1, 2]) existing[index].is_incomplete = true;
    const { pulled } = runPass(existing);
    assert.ok(!pulled.some(date => [dates[0], dates[1], dates[2]].includes(date)));
});
