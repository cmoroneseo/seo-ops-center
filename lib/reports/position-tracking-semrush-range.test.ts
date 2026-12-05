import assert from 'node:assert/strict';
import test from 'node:test';
import { snapRange } from './position-tracking-semrush-range';

test('exact matches and last check work with unsorted dates', () => {
    const dates = ['2026-02-20', '2026-01-20', '2026-04-20', '2026-04-17', '2026-03-20'];
    assert.deepEqual(snapRange(dates, 'last_check'), { currentDate: '2026-04-20', priorDate: '2026-04-17' });
    assert.deepEqual(snapRange(dates, 'last_month'), { currentDate: '2026-04-20', priorDate: '2026-03-20' });
    assert.deepEqual(snapRange(dates, 'last_3_months'), { currentDate: '2026-04-20', priorDate: '2026-01-20' });
    assert.equal(snapRange(dates, 'custom'), null);
});

test('snaps to the nearest check on either side, preferring earlier on a tie', () => {
    for (const [earlier, later, expected] of [[16, 25, 16], [14, 23, 23], [17, 23, 17]]) {
        const range = snapRange(['2026-04-20', `2026-03-${later}`, `2026-03-${earlier}`], 'last_month');
        assert.equal(range?.priorDate, `2026-03-${expected}`);
    }
});

test('calendar subtraction clamps to month end in leap and non-leap years', () => {
    for (const [currentDate, priorDate] of [['2024-03-31', '2024-02-29'], ['2026-03-31', '2026-02-28']]) {
        const dates = [currentDate, priorDate, currentDate.slice(0, 4) + '-03-01'];
        assert.deepEqual(snapRange(dates, 'last_month'), { currentDate, priorDate });
    }
    assert.deepEqual(snapRange(['2026-01-31', '2025-10-31'], 'last_3_months'),
        { currentDate: '2026-01-31', priorDate: '2025-10-31' });
});

test('two distinct dates are required and the prior date always precedes the latest check', () => {
    const current = '2026-04-20';
    for (const preset of ['last_check', 'last_month', 'last_3_months'] as const) {
        assert.equal(snapRange([], preset), null);
        assert.equal(snapRange([current], preset), null);
        assert.equal(snapRange([current, current], preset), null);
        assert.deepEqual(snapRange([current, '2026-01-01', current], preset),
            { currentDate: current, priorDate: '2026-01-01' });
    }
});
