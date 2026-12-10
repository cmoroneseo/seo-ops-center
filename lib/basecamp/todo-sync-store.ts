import { createAdminClient } from '../supabase/admin';
import { logClientActivity } from '../supabase/client-activity';
import type { SaveTodoSync, TaskTodoFields } from './todo-sync';

export const TODO_SYNC_COLUMNS = 'id, organization_id, client_id, title, basecamp_todo_id, basecamp_project_id, last_synced_at, due_date, description, custom_fields';

export function createTodoSyncWriter(admin: ReturnType<typeof createAdminClient>): SaveTodoSync {
    return async (task, patch, changes, now, actorName) => {
        if (!changes.length) return false;
        let query = admin.from('tasks')
            .update({ ...patch, last_synced_at: now })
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
        if ('due_date' in patch) {
            query = task.due_date === null ? query.is('due_date', null) : query.eq('due_date', task.due_date);
        }
        const { data, error } = await query.select('id').maybeSingle();
        if (error) throw error;
        if (!data) return false;

        if (task.clientId) {
            for (const field of ['due_date', 'description'] as const) {
                if (!changes.includes(field)) continue;
                await logClientActivity({
                    organizationId: task.organizationId,
                    clientId: task.clientId,
                    eventType: `task.${field}_synced`,
                    actorName,
                    metadata: {
                        taskId: task.id,
                        title: task.title,
                        source: 'basecamp',
                        ...(field === 'due_date' ? { previousDueDate: task.due_date, dueDate: patch.due_date } : {}),
                    },
                });
            }
        }
        return true;
    };
}

interface JoinedTodoRow extends TaskTodoFields {
    id: string;
    organization_id: string;
    client_id: string;
    title: string;
    basecamp_todo_id: number | string;
    basecamp_project_id: number | string;
    last_synced_at: string | null;
    clients: {
        name: string;
        organization_id: string;
        custom_fields: Record<string, unknown> | null;
    };
}

export function createTodoSyncSource(admin: ReturnType<typeof createAdminClient>, activeOnly: boolean) {
    const eligible = (countOnly = false) => {
        const query = admin.from('tasks')
            .select(
                `${TODO_SYNC_COLUMNS}, clients!inner(name, organization_id, custom_fields)`,
                countOnly ? { count: 'exact', head: true } : undefined,
            )
            .not('basecamp_todo_id', 'is', null)
            .not('basecamp_project_id', 'is', null)
            .not('clients.custom_fields->>basecamp_project_id', 'is', null);
        return activeOnly ? query.eq('clients.status', 'active') : query;
    };
    return {
        async count() {
            const { count, error } = await eligible(true);
            if (error || count === null) throw new Error('Could not count linked Basecamp tasks');
            return count;
        },
        async list(offset: number, limit: number) {
            // The existing tasks.client_id FK gives this join one client per task.
            const { data, error } = await eligible().order('id')
                .range(offset, offset + limit - 1)
                .overrideTypes<JoinedTodoRow[], { merge: false }>();
            if (error || !data) throw new Error('Could not read linked Basecamp tasks');
            return data.flatMap(row => {
                const projectId = String(row.basecamp_project_id);
                const todoId = String(row.basecamp_todo_id);
                if (row.organization_id !== row.clients.organization_id
                    || projectId !== String(row.clients.custom_fields?.basecamp_project_id)
                    || !/^\d+$/.test(projectId) || !/^\d+$/.test(todoId)) return [];
                return [{
                    id: row.id,
                    organizationId: row.organization_id,
                    clientId: row.client_id,
                    clientName: row.clients.name,
                    title: row.title,
                    basecampTodoId: todoId,
                    basecampProjectId: projectId,
                    lastSyncedAt: row.last_synced_at,
                    due_date: row.due_date,
                    description: row.description,
                    custom_fields: row.custom_fields,
                }];
            });
        },
    };
}
