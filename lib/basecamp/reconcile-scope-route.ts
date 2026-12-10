import { setTimeout as pause } from 'node:timers/promises';
import { bearerToken, isBotKeyToken } from '../bots/scope';
import { requireOrganizationAdmin } from '../security/tenant-authz';
import { createAdminClient } from '../supabase/admin';
import { isBasecampConfigured } from './api';
import { parseScopedTodoTaskIds, reconcileScopedBasecampTodos } from './todo-reconcile';
import { basecampTodoSyncOptions } from './todo-sync-options';
import { basecampSyncReadProvider } from './todo-sync-reader';
import { createTodoSyncSource, createTodoSyncWriter } from './todo-sync-store';

interface ReconcileScopeRouteDependencies {
    authorize: typeof requireOrganizationAdmin;
    isConfigured: () => boolean;
    reconcile: (input: { organizationId: string; taskIds: string[]; dryRun: boolean }) => ReturnType<typeof reconcileScopedBasecampTodos>;
}

const defaults: ReconcileScopeRouteDependencies = {
    authorize: requireOrganizationAdmin,
    isConfigured: isBasecampConfigured,
    reconcile(input) {
        const admin = createAdminClient();
        return reconcileScopedBasecampTodos(input, {
            ...createTodoSyncSource(admin, false),
            ...basecampSyncReadProvider(),
            save: createTodoSyncWriter(admin),
            pause: () => pause(100),
            now: () => new Date().toISOString(),
        }, basecampTodoSyncOptions());
    },
};

export function createBasecampReconcileScopePost({
    authorize, isConfigured, reconcile,
}: ReconcileScopeRouteDependencies = defaults) {
    return async (request: Request) => {
        if (isBotKeyToken(bearerToken(request.headers.get('authorization')))) {
            return Response.json({ error: 'This key cannot call that route.', code: 'forbidden' }, { status: 403 });
        }
        const body: { organizationId?: unknown; taskIds?: unknown; dryRun?: unknown; apply?: unknown } | null =
            await request.json().catch(() => null);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return Response.json({ error: 'Request body must be a JSON object.' }, { status: 400 });
        }

        try {
            const auth = await authorize(body.organizationId);
            if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
            const taskIds = parseScopedTodoTaskIds(body.taskIds);
            if ('error' in taskIds) return Response.json(taskIds, { status: 400 });
            if (!isConfigured()) return Response.json({ error: 'Basecamp configuration unavailable' }, { status: 503 });

            const dryRun = !(body.dryRun === false && body.apply === true);
            const result = await reconcile({ organizationId: auth.organizationId, taskIds: taskIds.ids, dryRun });
            if ('error' in result) return Response.json(result, { status: 400 });
            return Response.json({ mode: dryRun ? 'preview' : 'apply', ...result }, {
                headers: { 'Cache-Control': 'no-store' },
            });
        } catch {
            return Response.json({ error: 'Basecamp reconcile failed' }, { status: 500 });
        }
    };
}
