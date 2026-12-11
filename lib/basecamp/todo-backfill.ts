import {
    applyBasecampTodoToTask,
    basecampCompletionStatus,
    type BasecampTodoFields,
    type BasecampTodoStepFields,
    type LinkedTodoTask,
    type TodoSyncOptions,
} from './todo-sync';

export function planBasecampTodoBackfill(
    task: LinkedTodoTask,
    recording: (BasecampTodoFields | BasecampTodoStepFields) & { completed: boolean },
    options: TodoSyncOptions,
) {
    const { patch, changes } = applyBasecampTodoToTask(task, recording, options);
    const planned: string[] = changes.map(change => change === 'description' ? change : `update_${change}`);
    if (recording.due_on === null && task.due_date !== null) {
        planned.push(changes.includes('due_date') ? 'bc_null_app_has_date' : 'bc_null_app_has_date, skipped by default');
    }
    const status = basecampCompletionStatus(task, recording.completed, 'reconcile');
    if (status === 'done') planned.push('complete_in_app');
    if (status === 'todo') planned.push('reopen_in_app');
    return { patch, changes, plannedChange: planned.join(' + ') || 'none' };
}
