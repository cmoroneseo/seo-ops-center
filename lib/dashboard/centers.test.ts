import test from 'node:test';
import assert from 'node:assert/strict';
import { workWeek, coverage, sourceCheck } from './centers';
test('Pacific week starts on Monday even across DST', () => {
    assert.equal(workWeek(new Date('2026-03-09T06:59Z'))[0], '2026-03-02');
    assert.equal(workWeek(new Date('2026-03-09T07:00Z'))[0], '2026-03-09');
});
test('coverage counts entries, preserves decimal hours and distinguishes no records', () => {
    assert.equal(coverage([]).percent, '—');
    assert.deepEqual(
        coverage([
            { hours: 0.1, linked: true },
            { hours: 0.2, linked: false },
        ]),
        { linked: 1, missing: 1, percent: '50%', hours: 0.3 },
    );
});
test('a missing timestamp or failed connection never shows a recent sync', () => {
    const now = Date.parse('2026-12-15');
    assert.equal(sourceCheck('active', null, now), 'Unverified');
    assert.equal(sourceCheck('error', '2026-12-15', now), 'Sync error');
    assert.equal(sourceCheck('active', '2026-12-12', now), 'Over 48h');
    assert.equal(sourceCheck('active', '2026-12-14', now), 'Recent sync');
});
