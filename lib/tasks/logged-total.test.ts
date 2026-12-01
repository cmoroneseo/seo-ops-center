import assert from 'node:assert/strict';
import test from 'node:test';

import { formatLoggedTotal } from './logged-total.ts';

test('a tiny time entry is not rounded down to 0.0h', () => {
    assert.equal(formatLoggedTotal(0.01), '1m logged');
    assert.equal(formatLoggedTotal(0.06), '4m logged');
});

test('longer totals stay in hours and minutes', () => {
    assert.equal(formatLoggedTotal(1), '1h logged');
    assert.equal(formatLoggedTotal(1.5), '1h 30m logged');
    assert.equal(formatLoggedTotal(2.25), '2h 15m logged');
});
