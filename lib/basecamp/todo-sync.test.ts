import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { taskDescriptionText } from '../tasks/description';
import { reconcileBasecampTodos } from './todo-reconcile';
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
    assert.deepEqual(result.changes, ['due_date', 'description']);
});

test('matching derived descriptions and dates never write, regardless of the HTML mirror', async () => {
    const day = fc.integer({ min: 0, max: 3650 })
        .map(offset => new Date(Date.UTC(2022, 0, 1 + offset)).toISOString().slice(0, 10));
    const html = fc.oneof(fc.string(), fc.string().map(value => `<p>${value}</p>`));
    await fc.assert(fc.asyncProperty(
        fc.option(day), fc.option(html), fc.option(html), fc.boolean(), fc.constantFrom(null, ''),
        async (due_on, description, mirror, clearAppDueDateWhenBasecampHasNone, emptyDescription) => {
            const task = {
                id: 'task-a', organizationId: 'org-a', clientId: 'client-a', clientName: 'Client', title: 'Review',
                basecampTodoId: '77', basecampProjectId: '202', lastSyncedAt: null,
                parentTaskId: null, basecampParentTodoId: null, status: 'todo', statusHistory: [],
                due_date: due_on && `${due_on}T10:00:00+00`,
                description: taskDescriptionText(description) || emptyDescription,
                custom_fields: { basecamp_description_html: mirror },
            };
            const todo = { id: 77, due_on, description, completed: false };
            const options = { clearAppDueDateWhenBasecampHasNone };
            assert.deepEqual(applyBasecampTodoToTask(task, todo, options), { patch: {}, changes: [] });

            let saves = 0;
            const result = await reconcileBasecampTodos('true', {
                count: async () => 1,
                list: async () => [task],
                readTodo: async () => ({ ok: true, todo }),
                readSteps: async () => assert.fail('unexpected step read'),
                save: async () => { saves += 1; return true; },
                pause: async () => {},
                now: () => '2026-12-10T10:00:00.000Z',
            }, options);
            assert.equal(saves, 0);
            assert.ok('updated' in result);
            assert.equal(result.updated, 0);
        },
    ));
});

test('the applied UTC date matches Basecamp and reapplying any patch is a no-op', () => {
    const day = fc.integer({ min: 0, max: 3650 })
        .map(offset => new Date(Date.UTC(2022, 0, 1 + offset)).toISOString().slice(0, 10));
    fc.assert(fc.property(
        day, fc.option(day), fc.integer({ min: -720, max: 840 }), fc.constantFrom(-1, 0, 1), fc.boolean(),
        (original, dueOn, offset, minutesFromUtcMidnight, clearAppDueDateWhenBasecampHasNone) => {
            const utc = Date.parse(original) + minutesFromUtcMidnight * 60_000;
            const local = new Date(utc + offset * 60_000).toISOString().slice(0, -1);
            const sign = offset < 0 ? '-' : '+';
            const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
            const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
            const task = { due_date: `${local}${sign}${hours}:${minutes}`, description: null, custom_fields: { kept: true } };
            const todo = { due_on: dueOn, description: '<p>Details</p>' };
            const options = { clearAppDueDateWhenBasecampHasNone };
            const { patch } = applyBasecampTodoToTask(task, todo, options);
            const currentDay = new Date(utc).toISOString().slice(0, 10);
            const expected = dueOn === null && !clearAppDueDateWhenBasecampHasNone ? currentDay : dueOn;
            assert.equal('due_date' in patch, currentDay !== expected);
            assert.equal(taskDueDateUtcDay({ ...task, ...patch }.due_date), expected);
            assert.deepEqual(applyBasecampTodoToTask({ ...task, ...patch }, todo, options), { patch: {}, changes: [] });
        },
    ));
});

test('a provider null clears the date, and UTC-equivalent timestamps stay unchanged', () => {
    for (const due_date of ['2026-12-11T00:00:00+00', '2026-12-10T16:00:00-08:00']) {
        const task = { due_date, description: null, custom_fields: null };
        assert.deepEqual(applyBasecampTodoToTask(task, { due_on: '2026-12-11', description: '' }).patch, {});
        const todo = { due_on: null, description: '' };
        assert.deepEqual(applyBasecampTodoToTask(task, todo).patch, {});
        assert.deepEqual(applyBasecampTodoToTask(task, todo, { clearAppDueDateWhenBasecampHasNone: true }).patch, { due_date: null });
    }
});


test('steps sync due dates while preserving the app subtask description and custom fields', () => {
    const task = { due_date: '2026-12-07', description: 'App notes', custom_fields: { kept: true } };
    const step = { kind: 'step' as const, due_on: '2026-12-11' };
    const result = applyBasecampTodoToTask(task, step);
    assert.deepEqual(result, { patch: { due_date: '2026-12-11T00:00:00.000Z' }, changes: ['due_date'] });
    assert.deepEqual(applyBasecampTodoToTask({ ...task, ...result.patch }, step).patch, {});
    assert.deepEqual(applyBasecampTodoToTask(task, { ...step, due_on: null }).patch, {});
});

test('backfill reports date differences, protected blanks, and completion drift independently', async () => {
    const { planBasecampTodoBackfill } = await import('./todo-backfill');
    const task = {
        id: 'task-a', organizationId: 'org-a', clientId: 'client-a', title: 'Review',
        basecampTodoId: '77', basecampProjectId: '202', lastSyncedAt: null,
        parentTaskId: null, basecampParentTodoId: null, status: 'in_progress', statusHistory: [],
        due_date: '2026-12-07', description: 'Review', custom_fields: { kept: true },
    };
    const remote = { due_on: null, description: '<p>Review</p>', completed: true };
    assert.deepEqual(planBasecampTodoBackfill(task, remote, {}), {
        patch: {}, changes: [], plannedChange: 'bc_null_app_has_date, skipped by default + complete_in_app',
    });
    assert.equal(planBasecampTodoBackfill(task, { ...remote, due_on: '2026-12-11' }, {}).plannedChange,
        'update_due_date + complete_in_app');
    assert.deepEqual(planBasecampTodoBackfill(task, remote, { clearAppDueDateWhenBasecampHasNone: true }), {
        patch: { due_date: null, custom_fields: { kept: true, basecamp_description_html: '<p>Review</p>' } },
        changes: ['due_date'], plannedChange: 'update_due_date + bc_null_app_has_date + complete_in_app',
    });
});
