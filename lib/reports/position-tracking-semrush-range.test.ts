import assert from 'node:assert/strict';
import test from 'node:test';
import { snapRange } from './position-tracking-semrush-range';

const today = '2026-12-04';

test('calendar presets target November regardless of the day in December', () => {
    const dates = ['2026-12-04', '2026-09-01', '2026-11-30', '2026-11-01'];
    for (const day of ['2026-12-01', '2026-12-03', today]) {
        assert.deepEqual(snapRange(dates, 'last_month', day), { priorDate: '2026-11-01', currentDate: '2026-11-30' });
        assert.deepEqual(snapRange(dates, 'last_3_months', day), { priorDate: '2026-09-01', currentDate: '2026-11-30' });
    }
    assert.deepEqual(snapRange(dates, 'last_check', today), { priorDate: '2026-11-30', currentDate: today });
    assert.equal(snapRange(dates, 'custom', today), null);
});

test('calendar presets cross into the previous year in January', () => {
    const dates = ['2027-01-03', '2026-12-31', '2026-12-01', '2026-10-01'];
    assert.deepEqual(snapRange(dates, 'last_month', '2027-01-03'), { priorDate: '2026-12-01', currentDate: '2026-12-31' });
    assert.deepEqual(snapRange(dates, 'last_3_months', '2027-01-03'), { priorDate: '2026-10-01', currentDate: '2026-12-31' });
});

test('last month respects February in common and leap years and April after May 31', () => {
    for (const [day, priorDate, currentDate] of [
        ['2026-03-01', '2026-02-01', '2026-02-28'],
        ['2026-03-03', '2026-02-01', '2026-02-28'],
        ['2026-03-31', '2026-02-01', '2026-02-28'],
        ['2024-03-01', '2024-02-01', '2024-02-29'],
        ['2024-03-03', '2024-02-01', '2024-02-29'],
        ['2024-03-31', '2024-02-01', '2024-02-29'],
        ['2026-05-31', '2026-04-01', '2026-04-30'],
    ]) {
        assert.deepEqual(snapRange([currentDate, day, priorDate], 'last_month', day), { priorDate, currentDate });
    }
});

test('both endpoints snap to the nearest check, favoring the earlier date on ties', () => {
    const dates = ['2026-11-26', '2026-12-03', '2026-11-03', '2026-10-30', '2026-11-27'];
    assert.deepEqual(snapRange(dates, 'last_month', today), { priorDate: '2026-10-30', currentDate: '2026-11-27' });
});

test('coincident snaps fall back to the next earlier distinct check', () => {
    assert.deepEqual(snapRange(['2026-11-15', '2026-07-01', '2026-11-15'], 'last_month', today),
        { priorDate: '2026-07-01', currentDate: '2026-11-15' });
    assert.equal(snapRange(['2026-11-15', '2027-01-01'], 'last_month', today), null);
});

test('presets require at least two distinct dates', () => {
    for (const preset of ['last_check', 'last_month', 'last_3_months', 'custom'] as const) {
        for (const dates of [[], [today], [today, today]]) {
            assert.equal(snapRange(dates, preset, today), null);
        }
    }
});
