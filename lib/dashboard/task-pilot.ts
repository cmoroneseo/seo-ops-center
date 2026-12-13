import type { TaskStatus } from '../types';
import { filterTasks, type TaskFilter } from '../tasks/my-tasks';

export interface PilotTaskRow {
    id: string;
    organization_id: string;
    client_id: string | null;
    title: string;
    status: TaskStatus;
    assignee_ids: string[] | null;
    parent_task_id: string | null;
    due_date: string | null;
    blocked_reason: string | null;
    status_history: unknown;
    deliverable_id: string | null;
    deliverable: { id: string; organization_id: string; client_id: string; title: string; status: string } | null;
}

function historyEntries(value: unknown) {
    if (!Array.isArray(value)) return [];
    return value.flatMap(entry => {
        if (typeof entry?.status !== 'string' || typeof entry.at !== 'string' || !Number.isFinite(Date.parse(entry.at))) return [];
        return [{ status: String(entry.status), at: String(entry.at) }];
    });
}

export function pilotTasks(rows: PilotTaskRow[], org: string, clients: Map<string, string>, members: Map<string, string>) {
    return rows.filter(row => row.organization_id === org && !row.parent_task_id).map(row => {
        const d = row.deliverable;
        const linked = d && d.id === row.deliverable_id && d.organization_id === org &&
            d.client_id === row.client_id && clients.has(d.client_id);
        const assigneeIds = [...new Set(row.assignee_ids ?? [])];
        return {
            id: row.id, title: row.title, status: row.status,
            clientId: row.client_id, clientName: row.client_id ? clients.get(row.client_id) ?? 'Client unavailable' : 'No client',
            dueDate: row.due_date?.slice(0, 10),
            blocked: row.status === 'done' ? null : row.blocked_reason?.trim(),
            assigneeIds, assignees: assigneeIds.map(id => members.get(id) || 'Unknown member'),
            history: historyEntries(row.status_history),
            deliverable: linked ? { title: d.title, status: d.status } : null,
            missingLink: !!row.deliverable_id && !linked,
        };
    });
}

export type PilotTask = ReturnType<typeof pilotTasks>[number];

export function visibleTasks(tasks: PilotTask[], filter: TaskFilter, today: string, userId: string,
    client: string, assignee: string, search: string) {
    const term = search.trim().toLowerCase();
    return filterTasks(tasks, filter, today, userId).filter(task =>
        (!client || task.clientId === client) &&
        (!assignee || task.assigneeIds.includes(assignee)) &&
        [task.title, task.clientName, task.deliverable?.title, ...task.assignees]
            .some(value => value?.toLowerCase().includes(term)));
}
