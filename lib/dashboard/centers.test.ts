import test from 'node:test';
import assert from 'node:assert/strict';
import { activeCoverageFilter, reviewWeek, shiftWeek, teamHours, workWeek, coverage, sourceCheck } from './centers';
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
    assert.equal(sourceCheck('active', '2026-12-12', now), 'Last sync over 48 hours ago');
    assert.equal(sourceCheck('active', '2026-12-14', now), 'Recent sync');
});

test('coverage queries restrict clients to active records in the selected organization', () => {
    assert.deepEqual(activeCoverageFilter('org-a'), { organization_id: 'org-a', client_status: 'active' });
});

test('missing connections, setup and incomplete sync evidence have distinct labels', () => {
    const now = Date.parse('2026-12-15');
    assert.equal(sourceCheck(null, null, now), 'Not connected');
    assert.equal(sourceCheck('pending_setup', null, now), 'Setup in progress');
    assert.equal(sourceCheck('disconnected', null, now), 'Disconnected');
    assert.equal(sourceCheck('active', '2026-12-16', now), 'Unverified');
    assert.equal(sourceCheck('active', '2026-12-13', now), 'Recent sync');
});

test('review weeks cover Pacific Monday through Sunday across DST and year boundaries', () => {
    const current = workWeek(new Date('2026-11-02T08:00Z'));
    assert.equal(current[0], '2026-11-02');
    assert.equal(workWeek(new Date('2026-11-02T07:59Z'))[0], '2026-10-26');
    const prior = shiftWeek(current[0], -1);
    assert.equal(reviewWeek(current, prior)?.[6], '2026-11-01');
    assert.equal(shiftWeek(prior, 1), current[0]);
    assert.equal(shiftWeek('2026-01-05', -1), '2025-12-29');
    assert.equal(reviewWeek(current, '2026-03-02')?.[6], '2026-03-08');
    assert.deepEqual(reviewWeek(current), current);
    for (const date of ['2026-11-09', '2026-10-27', '2026-02-30', 'invalid'])
        assert.equal(reviewWeek(current, date), null);
});

test('daily team hours reconcile to the weekly ledger without merging identical names', () => {
    const base = { member: 'Test', memberId: 'a', date: '2026-10-26', linked: true };
    const rows = [
        { ...base, hours: 0.1 },
        { ...base, hours: 0.2 },
        { ...base, memberId: 'b', date: '2026-11-01', hours: 1.25, linked: false },
    ];
    const team = teamHours(rows);
    assert.equal(team.size, 2);
    assert.equal(team.get('a')?.days.get(base.date), 30);
    assert.equal(team.get('b')?.days.has(base.date), false);
    assert.equal([...team.values()].reduce((sum, row) => sum + row.total, 0) / 100, coverage(rows).hours);
    assert.equal(coverage(rows).percent, '67%');
    assert.equal(teamHours([]).size, 0);
});
