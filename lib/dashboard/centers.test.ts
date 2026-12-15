import test from 'node:test';
import assert from 'node:assert/strict';
import { activeCoverageFilter, workWeek, coverage, sourceCheck } from './centers';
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
