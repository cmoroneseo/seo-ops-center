import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotTasks, visibleTasks, type PilotTaskRow } from './task-pilot';

const base: PilotTaskRow = {
    id: 'one', title: 'Inspect content', status: 'in_progress', organization_id: 'org', client_id: 'a',
    parent_task_id: null, due_date: '2026-12-11T11:00:00Z', blocked_reason: ' Awaiting copy ',
    assignee_ids: ['me', 'sam', 'me'], status_history: [null, { status: 'todo', at: 'invalid' },
        { status: 'in_progress', at: '2026-12-01T10:00:00Z', by: 'private' }],
    deliverable_id: 'post', deliverable: { id: 'post', organization_id: 'org', client_id: 'a', title: 'Article', status: 'Review' },
};
const map = (rows: PilotTaskRow[]) => pilotTasks(rows, 'org', new Map([['a', 'Alpha'], ['b', 'Beta']]),
    new Map([['me', 'Owner'], ['sam', 'Sam']]));

test('task reads exclude subtasks and foreign organizations and expose only matched deliverables', () => {
    const rows = map([base, { ...base, parent_task_id: 'one' }, { ...base, organization_id: 'other' }]);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].deliverable, { title: 'Article', status: 'Review' });
    for (const mismatch of [{ id: 'other' }, { organization_id: 'other' }, { client_id: 'b' }]) {
        const [task] = map([{ ...base, deliverable: { ...base.deliverable!, ...mismatch } }]);
        assert.equal(task.missingLink, true);
        assert.equal(task.deliverable, null);
    }
});

test('multi-assignment, blockers and status history stay distinct from completion', () => {
    const [active, done] = map([base, { ...base, status: 'done', assignee_ids: ['missing'] }]);
    assert.deepEqual(active.assignees, ['Owner', 'Sam']);
    assert.deepEqual(active.history, [{ status: 'in_progress', at: '2026-12-01T10:00:00Z' }]);
    assert.equal(active.blocked, 'Awaiting copy');
    assert.equal(done.blocked, null);
    assert.deepEqual(done.assignees, ['Unknown member']);
});

test('client, assignee, keyword and Classic date filters intersect without counting completed work as overdue', () => {
    const rows = map([base, { ...base, id: 'two', status: 'done' },
        { ...base, id: 'three', client_id: 'b', assignee_ids: null, due_date: null }]);
    assert.deepEqual(visibleTasks(rows, 'overdue', '2026-12-12', 'me', 'a', 'sam', ' ARTICLE '), [rows[0]]);
    assert.deepEqual(visibleTasks(rows, 'mine', '2026-12-12', 'me', 'b', '', ''), []);
    assert.deepEqual(visibleTasks(rows, 'unassigned', '2026-12-12', 'me', 'b', '', 'Beta'), [rows[2]]);
    assert.deepEqual(visibleTasks(rows, 'no_due_date', '2026-12-12', 'me', '', '', ''), [rows[2]]);
    assert.deepEqual(visibleTasks(rows, 'all', '2026-12-12', 'me', 'b', '', 'Article'), []);
});
