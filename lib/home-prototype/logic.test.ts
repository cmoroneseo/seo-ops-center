import test from 'node:test';
import assert from 'node:assert/strict';

import { buildScenario, makeTask, TODAY, USER_FOR_ROLE } from './fixtures.ts';
import { agencyTotals, buildQueue, declineGroups, dueBucket, movers, pctChange, teamExceptions } from './logic.ts';

test('dueBucket sorts by calendar day, not time', () => {
    const task = (due: string | null, status: 'todo' | 'done' = 'todo') => makeTask({ id: 'x', title: 'x', client: 'north', due, status });
    assert.equal(dueBucket(task('2026-10-07'), TODAY), 'overdue');
    assert.equal(dueBucket(task(TODAY), TODAY), 'today');
    assert.equal(dueBucket(task('2026-10-09'), TODAY), 'upcoming');
    assert.equal(dueBucket(task(null), TODAY), 'undated');
    assert.equal(dueBucket(task('2026-10-01', 'done'), TODAY), 'done');
});

test('pctChange never invents a percent', () => {
    assert.equal(pctChange({ current: 5, previous: null }), null);
    assert.equal(pctChange({ current: null, previous: 5 }), null);
    assert.equal(pctChange({ current: 5, previous: 0 }), null);
    assert.equal(pctChange({ current: 90, previous: 100 }), -0.1);
});

test('declines group per client and skip missing or incomparable data', () => {
    const data = buildScenario('normal');
    const groups = declineGroups(data.search['28d'], data.tasks);
    assert.deepEqual(groups.map(group => group.clientId), ['harbor', 'summit']);
    assert.ok(groups[0].signals.length >= 2, 'Harbor groups clicks, impressions and position into one row');
    assert.equal(groups[1].linkedTask?.id, 't-302', 'Summit already has an investigation');

    const issues = buildScenario('issues');
    const issueGroups = declineGroups(issues.search['28d'], issues.tasks);
    assert.ok(!issueGroups.some(group => group.clientId === 'bright' || group.clientId === 'north'));
    assert.ok(issueGroups.every(group => group.preliminary));
});

test('manager queue puts the unclaimed decline first and excludes later tasks', () => {
    const data = buildScenario('normal');
    const queue = buildQueue('manager', { tasks: data.tasks, model: data.search['28d'], userId: USER_FOR_ROLE.manager, today: TODAY });
    assert.equal(queue[0].id, 'decline-harbor');
    assert.ok(queue.every(item => item.kind === 'decline' || item.bucket === 'overdue' || item.bucket === 'today'));
});

test('member queue leads with their most overdue task', () => {
    const data = buildScenario('normal');
    const queue = buildQueue('member', { tasks: data.tasks, model: data.search['28d'], userId: USER_FOR_ROLE.member, today: TODAY });
    assert.equal(queue[0].id, 't-201');
    assert.ok(queue.every(item => item.kind === 'task'));
});

test('all clear has no declines, no team exceptions, no missing data', () => {
    const data = buildScenario('clear');
    for (const period of ['7d', '28d'] as const) {
        assert.equal(declineGroups(data.search[period], data.tasks).length, 0, period);
        assert.equal(movers(data.search[period]).missing.length, 0, period);
    }
    const team = teamExceptions(data.tasks, data.people, TODAY);
    assert.equal(team.overdueCount, 0);
    assert.equal(team.unassigned.length, 0);
});

test('agency totals compare only paired clients', () => {
    const totals = agencyTotals(buildScenario('issues').search['28d']);
    assert.equal(totals.total, 6);
    assert.equal(totals.reporting, 3);
    assert.equal(totals.paired, 2);
});
