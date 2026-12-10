import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { applyBasecampTodoToTask, taskDueDateUtcDay } from './todo-sync';

test('Looda House Pawn moves from December 7 to December 11 and retains other custom fields', () => {
    const result = applyBasecampTodoToTask({
        due_date: '2026-12-07T00:00:00+00:00',
        description: '<div>Review</div>',
        custom_fields: { basecamp_source_todolist_id: '45', other: { key: true } },
    }, { due_on: '2026-12-11', description: '<div>Review</div>' });
    assert.deepEqual(result.patch, {
        due_date: '2026-12-11T00:00:00.000Z',
        description: 'Review',
        custom_fields: { basecamp_source_todolist_id: '45', other: { key: true }, basecamp_description_html: '<div>Review</div>' },
    });
    assert.deepEqual(result.changes, ['due_date', 'description', 'basecamp_description_html']);
});

test('the applied UTC date matches Basecamp and reapplying any patch is a no-op', () => {
    const day = fc.integer({ min: 0, max: 3650 })
        .map(offset => new Date(Date.UTC(2022, 0, 1 + offset)).toISOString().slice(0, 10));
    fc.assert(fc.property(
        day, fc.option(day), fc.integer({ min: -720, max: 840 }), fc.constantFrom(-1, 0, 1),
        (original, dueOn, offset, minutesFromUtcMidnight) => {
            const utc = Date.parse(original) + minutesFromUtcMidnight * 60_000;
            const local = new Date(utc + offset * 60_000).toISOString().slice(0, -1);
            const sign = offset < 0 ? '-' : '+';
            const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
            const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
            const task = { due_date: `${local}${sign}${hours}:${minutes}`, description: null, custom_fields: { kept: true } };
            const todo = { due_on: dueOn, description: '<p>Details</p>' };
            const { patch } = applyBasecampTodoToTask(task, todo);
            const currentDay = new Date(utc).toISOString().slice(0, 10);
            assert.equal('due_date' in patch, currentDay !== dueOn);
            assert.equal(taskDueDateUtcDay({ ...task, ...patch }.due_date), dueOn);
            assert.deepEqual(applyBasecampTodoToTask({ ...task, ...patch }, todo), { patch: {}, changes: [] });
        },
    ));
});

test('a provider null clears the date, and UTC-equivalent timestamps stay unchanged', () => {
    for (const due_date of ['2026-12-11T00:00:00+00', '2026-12-10T16:00:00-08:00']) {
        const task = { due_date, description: null, custom_fields: null };
        assert.deepEqual(applyBasecampTodoToTask(task, { due_on: '2026-12-11', description: '' }).patch, {});
        assert.deepEqual(applyBasecampTodoToTask(task, { due_on: null, description: '' }).patch, { due_date: null });
    }
});
