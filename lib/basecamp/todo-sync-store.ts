import { createAdminClient } from '../supabase/admin';
import { logClientActivity } from '../supabase/client-activity';
import { taskStatusColumns } from '../tasks/status';
import type { LinkedTodoTask, SaveTodoSync, TaskTodoFields } from './todo-sync';

const TODO_SYNC_COLUMNS = 'id, organization_id, client_id, title, basecamp_todo_id, basecamp_project_id, last_synced_at, due_date, description, custom_fields, status, status_history, basecamp_sync_state, parent_task_id, assignee_ids';
const PARENT_COLUMNS = 'id, organization_id, client_id, basecamp_todo_id, basecamp_project_id';

export function createTodoSyncWriter(admin: ReturnType<typeof createAdminClient>): SaveTodoSync {
    return async (task, patch, changes, now, actorName, completion) => {
        if (!changes.length && !completion) return false;
        const statusPatch = completion ? {
            ...taskStatusColumns({ status: completion.status, now }),
            status_history: [...task.statusHistory, { status: completion.status, at: now, by: actorName }],
        } : {};
        let query = admin.from('tasks')
            .update({ ...patch, ...statusPatch, last_synced_at: now })
            .eq('id', task.id)
            .eq('organization_id', task.organizationId)
            .eq('basecamp_todo_id', task.basecampTodoId)
            .eq('basecamp_project_id', task.basecampProjectId);

        // Competing syncs stamp this column. Guard the snapshot without putting
        // imported HTML or attachment identifiers in the request URL.
        query = task.clientId ? query.eq('client_id', task.clientId) : query.is('client_id', null);
        query = task.lastSyncedAt === null
            ? query.is('last_synced_at', null)
            : query.eq('last_synced_at', task.lastSyncedAt);
        query = task.parentTaskId ? query.eq('parent_task_id', task.parentTaskId) : query.is('parent_task_id', null);
        if (completion) query = query.eq('status', task.status);
        if ('due_date' in patch) {
            query = task.due_date === null ? query.is('due_date', null) : query.eq('due_date', task.due_date);
        }
        if ('assignee_ids' in patch) query = query.eq('assignee_ids', `{${task.assigneeIds.join(',')}}`);
        const { data, error } = await query.select('id').maybeSingle();
        if (error) throw error;
        if (!data) return false;

        if (task.clientId) {
            if (completion && (completion.status === 'done' || completion.logReopen)) {
                await logClientActivity({
                    organizationId: task.organizationId,
                    clientId: task.clientId,
                    eventType: completion.status === 'done' ? 'task.completed' : 'task.status_changed',
                    actorName,
                    metadata: {
                        taskId: task.id,
                        title: task.title,
                        source: 'basecamp',
                        ...(completion.status === 'done' ? { completedAt: now } : { status: 'todo' }),
                    },
                });
            }
            for (const field of changes) {
                await logClientActivity({
                    organizationId: task.organizationId,
                    clientId: task.clientId,
                    eventType: `task.${field}_synced`,
                    actorName: field === 'assignee_ids' ? undefined : actorName,
                    metadata: field === 'assignee_ids' ? {
                        taskId: task.id,
                        source: 'basecamp',
                        previousAssigneeIds: task.assigneeIds,
                        assigneeIds: patch.assignee_ids,
                    } : {
                        taskId: task.id,
                        title: patch.title ?? task.title,
                        source: 'basecamp',
                        ...(field === 'due_date' ? { previousDueDate: task.due_date, dueDate: patch.due_date } : {}),
                        ...(field === 'title' ? { previousTitle: task.title } : {}),
                    },
                });
            }
        }
        return true;
    };
}

interface TodoRow extends TaskTodoFields {
    id: string;
    assignee_ids: string[];
    organization_id: string;
    client_id: string | null;
    title: string;
    basecamp_todo_id: number | string | null;
    basecamp_project_id: number | string | null;
    last_synced_at: string | null;
    status: string;
    status_history: unknown;
    basecamp_sync_state: string | null;
    parent_task_id: string | null;
}

type ParentRow = Pick<TodoRow, 'id' | 'organization_id' | 'client_id' | 'basecamp_todo_id' | 'basecamp_project_id'>;

interface JoinedTodoRow extends TodoRow {
    clients: {
        name: string;
        organization_id: string;
        custom_fields: Record<string, unknown> | null;
    };
    parent?: ParentRow | null;
}

function recordingId(value: number | string | null | undefined): string | null {
    const id = String(value ?? '');
    return /^\d+$/.test(id) ? id : null;
}

function rowToLinkedTodoTask(row: TodoRow, parent?: ParentRow | null): LinkedTodoTask | null {
    const todoId = recordingId(row.basecamp_todo_id);
    const projectId = recordingId(row.basecamp_project_id);
    if (!todoId || !projectId) return null;
    const parentTodoId = parent && parent.organization_id === row.organization_id
        && parent.client_id === row.client_id && recordingId(parent.basecamp_project_id) === projectId
        ? recordingId(parent.basecamp_todo_id)
        : null;
    return {
        id: row.id,
        assigneeIds: row.assignee_ids,
        organizationId: row.organization_id,
        clientId: row.client_id,
        title: row.title,
        basecampTodoId: todoId,
        basecampProjectId: projectId,
        lastSyncedAt: row.last_synced_at,
        parentTaskId: row.parent_task_id,
        basecampParentTodoId: parentTodoId,
        status: row.status,
        statusHistory: Array.isArray(row.status_history) ? row.status_history : [],
        basecampSyncState: row.basecamp_sync_state,
        due_date: row.due_date,
        description: row.description,
        custom_fields: row.custom_fields,
    };
}

function rowToReconcileTasks(row: JoinedTodoRow, parent?: ParentRow | null) {
    const task = rowToLinkedTodoTask(row, parent);
    if (!task || row.organization_id !== row.clients.organization_id
        || task.basecampProjectId !== String(row.clients.custom_fields?.basecamp_project_id)) return [];
    return [{ ...task, clientName: row.clients.name }];
}

async function loadTaskParents(admin: ReturnType<typeof createAdminClient>, rows: TodoRow[]) {
    const ids = [...new Set(rows.flatMap(row => row.parent_task_id ? [row.parent_task_id] : []))];
    if (!ids.length) return new Map<string, ParentRow>();
    const { data, error } = await admin.from('tasks')
        .select(PARENT_COLUMNS)
        .in('id', ids)
        .overrideTypes<ParentRow[], { merge: false }>();
    if (error) throw error;
    return new Map((data ?? []).map(parent => [parent.id, parent]));
}

export async function findLinkedTodoTask(admin: ReturnType<typeof createAdminClient>, todoId: string) {
    const { data, error } = await admin.from('tasks')
        .select(TODO_SYNC_COLUMNS)
        .eq('basecamp_todo_id', todoId)
        .maybeSingle()
        .overrideTypes<TodoRow, { merge: false }>();
    if (error) throw error;
    if (!data) return null;
    const parents = await loadTaskParents(admin, [data]);
    return rowToLinkedTodoTask(data, parents.get(data.parent_task_id ?? ''));
}

export function createTodoSyncSource(admin: ReturnType<typeof createAdminClient>, activeOnly: boolean) {
    const eligible = ({ countOnly = false, scoped = false } = {}) => {
        const parent = scoped ? `, parent:parent_task_id(${PARENT_COLUMNS})` : '';
        const query = admin.from('tasks')
            .select(
                `${TODO_SYNC_COLUMNS}, clients!inner(name, organization_id, custom_fields)${parent}`,
                countOnly ? { count: 'exact', head: true } : undefined,
            )
            .not('basecamp_todo_id', 'is', null)
            .not('basecamp_project_id', 'is', null)
            .not('clients.custom_fields->>basecamp_project_id', 'is', null);
        return activeOnly && !scoped ? query.eq('clients.status', 'active') : query;
    };
    return {
        async count() {
            const { count, error } = await eligible({ countOnly: true });
            if (error || count === null) throw new Error('Could not count linked Basecamp tasks');
            return count;
        },
        async list(offset: number, limit: number) {
            // The existing tasks.client_id FK gives this join one client per task.
            const { data, error } = await eligible().order('id')
                .range(offset, offset + limit - 1)
                .overrideTypes<JoinedTodoRow[], { merge: false }>();
            if (error || !data) throw new Error('Could not read linked Basecamp tasks');
            const parents = await loadTaskParents(admin, data);
            return data.flatMap(row => rowToReconcileTasks(row, parents.get(row.parent_task_id ?? '')));
        },
        async listByIds(organizationId: string, ids: string[]) {
            // Embedded parent linkage verifies steps without adding tasks to the scan.
            const { data, error } = await eligible({ scoped: true })
                .eq('organization_id', organizationId)
                .eq('clients.organization_id', organizationId)
                .eq('parent.organization_id', organizationId)
                .in('id', ids)
                .overrideTypes<JoinedTodoRow[], { merge: false }>();
            if (error || !data) throw new Error('Could not read scoped Basecamp tasks');
            return data.flatMap(row => rowToReconcileTasks(row, row.parent));
        },
    };
}
