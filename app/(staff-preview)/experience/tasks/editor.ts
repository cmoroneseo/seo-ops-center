'use server';

import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { taskWorkspace } from '@/lib/dashboard/task-workspace';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { rowToTask } from '@/lib/supabase/tasks';

// Recheck the active membership when opening an editor, including from a stale tab.
// Writes still use the shared task commands and the signed-in user's RLS policies.
export async function openTaskEditor(taskId: string | null, clientId: string | null) {
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') return null;
    const access = taskWorkspace(process.env, boot.session);
    if (!access) return null;
    for (const id of [taskId, clientId]) {
        if (id !== null && (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) return null;
    }
    const db = await createUserSupabaseClient();
    if (clientId) {
        const client = await db.from('clients').select('id').eq('organization_id', access.organizationId)
            .eq('id', clientId).maybeSingle();
        if (client.error || !client.data) return null;
    }
    if (!taskId) return { ...access, task: null };
    const { data, error } = await db.from('tasks').select('*, clients(name)')
        .eq('organization_id', access.organizationId).eq('id', taskId).is('parent_task_id', null).maybeSingle();
    if (error || !data || data.client_id !== clientId) return null;
    return { ...access, task: rowToTask(data) };
}
