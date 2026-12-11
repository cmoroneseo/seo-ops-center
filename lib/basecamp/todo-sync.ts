import { planTaskIgnoresBasecampReopen } from '../seo-plan/basecamp-push';
import { normalizeDescriptionText, taskDescriptionText } from '../tasks/description';

export interface BasecampTodoStepFields {
    kind: 'step';
    title: string;
    due_on: string | null;
}

export interface TodoSyncOptions {
    clearAppDueDateWhenBasecampHasNone?: boolean;
}

export interface BasecampTodoFields {
    due_on: string | null;
    description: string | null;
}

export interface TaskTodoFields {
    title?: string;
    due_date: string | null;
    description: string | null;
    custom_fields: Record<string, unknown> | null;
}

export type TodoSyncPatch = Partial<TaskTodoFields & { assignee_ids: string[] }>;
export type TodoFieldChange = 'due_date' | 'description' | 'title';
export type TodoSyncChange = TodoFieldChange | 'assignee_ids';

export function basecampDueOnToTaskDueDate(dueOn: string | null): string | null {
    if (dueOn === null || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) return null;
    const timestamp = `${dueOn}T00:00:00.000Z`;
    return taskDueDateUtcDay(timestamp) === dueOn ? timestamp : null;
}

/** Task dates are UTC calendar days. Postgres may return offsets as +00 or +00:00. */
export function taskDueDateUtcDay(value: string | null): string | null {
    if (!value) return null;
    const timestamp = Date.parse(value.replace(/([T ].*[+-]\d{2})$/, '$1:00'));
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

export function applyBasecampTodoToTask(
    task: TaskTodoFields,
    todo: Partial<BasecampTodoFields> | BasecampTodoStepFields,
    options: TodoSyncOptions = {},
    { syncFields = true, completion }: { syncFields?: boolean; completion?: TodoCompletionStatus } = {},
): {
    patch: TodoSyncPatch;
    changes: TodoFieldChange[];
} {
    const patch: TodoSyncPatch = {};
    const changes: TodoFieldChange[] = [];
    if (syncFields && todo.due_on !== undefined) {
        // An undated recording preserves the app date unless clearing is enabled.
        const dueDate = basecampDueOnToTaskDueDate(todo.due_on);
        const dueDateChanged = todo.due_on === null
            ? options.clearAppDueDateWhenBasecampHasNone === true && task.due_date !== null
            : dueDate !== null && todo.due_on !== taskDueDateUtcDay(task.due_date);
        if (dueDateChanged) {
            patch.due_date = dueDate;
            changes.push('due_date');
        }
    }
    if ('kind' in todo) {
        if (todo.kind === 'step' && syncFields) {
            const title = todo.title.trim();
            if (title && title !== task.title?.trim()) {
                patch.title = title;
                changes.push('title');
            }
        }
        return { patch, changes };
    }
    if (todo.description !== null && typeof todo.description !== 'string') return { patch, changes };

    const html = todo.description || null;
    if (syncFields) {
        const description = normalizeDescriptionText(taskDescriptionText(html));
        const stored = normalizeDescriptionText(taskDescriptionText(task.description));
        if (stored !== description || stored !== normalizeDescriptionText(task.description)) {
            patch.description = description || null;
            changes.push('description');
        }
    }
    if ((changes.length || completion) && (task.custom_fields?.basecamp_description_html ?? null) !== html) {
        patch.custom_fields = { ...task.custom_fields, basecamp_description_html: html };
    }
    return { patch, changes };
}

/** Require explicit fields so an incomplete provider response cannot clear a task. */
export function hasBasecampTodoFields(value: unknown): value is BasecampTodoFields {
    if (typeof value !== 'object' || value === null) return false;
    if (!('due_on' in value) || !('description' in value)) return false;
    const day = value.due_on;
    return (day === null || (typeof day === 'string' && basecampDueOnToTaskDueDate(day) !== null))
        && (value.description === null || typeof value.description === 'string');
}

export interface LinkedTodoTask extends TaskTodoFields {
    id: string;
    assigneeIds: string[];
    organizationId: string;
    clientId: string | null;
    title: string;
    basecampTodoId: string;
    basecampProjectId: string;
    lastSyncedAt: string | null;
    parentTaskId: string | null;
    basecampParentTodoId: string | null;
    status: string;
    statusHistory: unknown[];
    basecampSyncState?: string | null;
}

export type TodoCompletionStatus = 'done' | 'todo';

export function basecampCompletionStatus(
    task: Pick<LinkedTodoTask, 'status' | 'basecampSyncState'>,
    completed: boolean,
    mode: 'webhook' | 'reconcile',
): TodoCompletionStatus | 'plan-reopen' | null {
    if (completed) return task.status === 'done' ? null : 'done';
    if (mode === 'reconcile') return task.status === 'done' ? 'todo' : null;
    if (planTaskIgnoresBasecampReopen(task.basecampSyncState)) return 'plan-reopen';
    return task.status === 'todo' ? null : 'todo';
}

export type SaveTodoSync = (
    task: LinkedTodoTask,
    patch: TodoSyncPatch,
    changes: readonly TodoSyncChange[],
    now: string,
    actorName: string,
    completion?: { status: TodoCompletionStatus; logReopen: boolean },
) => Promise<boolean>;
