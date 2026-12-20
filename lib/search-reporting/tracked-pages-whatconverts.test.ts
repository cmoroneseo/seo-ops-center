import assert from 'node:assert/strict';
import test from 'node:test';

import { completeCalendarLeadDates, whatConvertsWindowTotal } from './tracked-pages-whatconverts';
import { eachDate } from './tracked-pages';

const counts = { calls: 2, qualifiedCalls: 1, forms: 3, textMessages: 0 };

test('window totals stay blank unless every requested date is covered', () => {
    const daily = new Map([['2026-12-18', counts]]);
    const covered = new Set(['2026-12-17', '2026-12-18']);
    assert.deepEqual(whatConvertsWindowTotal(daily, covered, ['2026-12-17', '2026-12-18']), {
        calls: 2, qualifiedCalls: 1, forms: 3, textMessages: 0,
    });
    assert.equal(whatConvertsWindowTotal(daily, covered, ['2026-12-17', '2026-12-18', '2026-12-19']), null);
    assert.equal(whatConvertsWindowTotal(undefined, covered, ['2026-12-18']), null);
    assert.equal(whatConvertsWindowTotal(daily, covered, []), null);
});

test('calendar lead dates drop only trailing uncovered Pacific today and later UTC dates', () => {
    const covered = new Set(eachDate('2026-12-01', '2026-12-18'));
    assert.deepEqual(
        completeCalendarLeadDates(eachDate('2026-12-13', '2026-12-19'), covered, '2026-12-19'),
        eachDate('2026-12-13', '2026-12-18'),
    );
    assert.deepEqual(
        completeCalendarLeadDates(eachDate('2026-12-13', '2026-12-20'), covered, '2026-12-19'),
        eachDate('2026-12-13', '2026-12-18'),
    );
    assert.deepEqual(
        completeCalendarLeadDates(eachDate('2026-12-13', '2026-12-19'), new Set([...covered, '2026-12-19']), '2026-12-19'),
        eachDate('2026-12-13', '2026-12-19'),
    );
    assert.deepEqual(
        completeCalendarLeadDates(eachDate('2026-12-13', '2026-12-19'), new Set(eachDate('2026-12-01', '2026-12-17')), '2026-12-19'),
        eachDate('2026-12-13', '2026-12-18'),
    );
    assert.equal(
        whatConvertsWindowTotal(new Map(), new Set(eachDate('2026-12-01', '2026-12-17')),
            completeCalendarLeadDates(eachDate('2026-12-13', '2026-12-19'), new Set(eachDate('2026-12-01', '2026-12-17')), '2026-12-19')),
        null,
    );
});
