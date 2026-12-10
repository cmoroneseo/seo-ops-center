import { taskDescriptionText } from '../tasks/description';

export interface BasecampTodoFields {
    due_on: string | null;
    description: string | null;
}

export interface TaskTodoFields {
    due_date: string | null;
    description: string | null;
    custom_fields: Record<string, unknown> | null;
}

export type TodoSyncPatch = Partial<TaskTodoFields>;
export type TodoSyncChange = 'due_date' | 'description' | 'basecamp_description_html';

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

export function applyBasecampTodoToTask(task: TaskTodoFields, todo: BasecampTodoFields): {
    patch: TodoSyncPatch;
    changes: TodoSyncChange[];
} {
    const patch: TodoSyncPatch = {};
    const changes: TodoSyncChange[] = [];
    // The ownership flag controls outbound edits. Inbound always mirrors the
    // linked to-do, including after edits made directly in Basecamp.
    const dueDate = basecampDueOnToTaskDueDate(todo.due_on);
    const dueDateChanged = todo.due_on === null
        ? task.due_date !== null
        : dueDate !== null && todo.due_on !== taskDueDateUtcDay(task.due_date);
    if (dueDateChanged) {
        patch.due_date = dueDate;
        changes.push('due_date');
    }
    const html = todo.description || null;
    const description = taskDescriptionText(html) || null;
    if (task.description !== description) {
        patch.description = description;
        changes.push('description');
    }
    if ((task.custom_fields?.basecamp_description_html ?? null) !== html) {
        patch.custom_fields = { ...task.custom_fields, basecamp_description_html: html };
        changes.push('basecamp_description_html');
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
    organizationId: string;
    clientId: string | null;
    title: string;
    basecampTodoId: string;
    basecampProjectId: string;
    lastSyncedAt: string | null;
}

export type SaveTodoSync = (
    task: LinkedTodoTask,
    patch: TodoSyncPatch,
    changes: readonly TodoSyncChange[],
    now: string,
    actorName: string,
) => Promise<boolean>;
