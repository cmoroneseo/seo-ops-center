import { isBasecampConfigured } from '@/lib/basecamp/api';
import { reconcileBasecampTodos } from '@/lib/basecamp/todo-reconcile';
import { createTodoSyncSource, createTodoSyncWriter } from '@/lib/basecamp/todo-sync-store';
import { basecampSyncReadProvider } from '@/lib/basecamp/todo-sync-reader';
import { basecampTodoSyncOptions } from '@/lib/basecamp/todo-sync-options';
import { cronAuthorized } from '@/lib/security/cron-auth';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request) {
    if (!cronAuthorized(request)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const enabled = process.env.BASECAMP_RECONCILE_ENABLED;
    if (enabled !== 'true') return Response.json({ skipped: 'disabled' });
    if (!isBasecampConfigured()) {
        return Response.json({ error: 'Basecamp configuration unavailable' }, { status: 503 });
    }

    try {
        const admin = createAdminClient();
        const result = await reconcileBasecampTodos(enabled, {
            ...createTodoSyncSource(admin, true),
            ...basecampSyncReadProvider(),
            save: createTodoSyncWriter(admin),
            pause: () => new Promise(resolve => setTimeout(resolve, 100)),
            now: () => new Date().toISOString(),
        }, basecampTodoSyncOptions());
        return Response.json(result);
    } catch {
        return Response.json({ error: 'Basecamp reconcile failed' }, { status: 500 });
    }
}
