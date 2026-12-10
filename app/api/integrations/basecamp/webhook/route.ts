import { createAdminClient } from '@/lib/supabase/admin';
import {
    getBasecampTodo,
    isBasecampConfigured,
    readBasecampTodoSteps,
} from '@/lib/basecamp/api';
import { createBasecampWebhookPost } from '@/lib/basecamp/webhook-route';
import { createTodoSyncWriter, findLinkedTodoTask } from '@/lib/basecamp/todo-sync-store';

export const dynamic = 'force-dynamic';

/**
 * POST /api/integrations/basecamp/webhook
 *
 * Basecamp does not sign webhook requests or support custom request headers.
 * Treat the payload as an untrusted notification, then verify the canonical
 * linked to-do through the authenticated Basecamp API before changing state.
 * Handles:
 *   - Todo completion → marks the linked task as done, with completed_at
 *   - Todo uncomplete → reopens a non-plan task. SEO Plan tasks stay as they
 *     are: a Basecamp reopen does not reopen a plan task.
 *   - Todo schedule and content changes → mirror the linked to-do's fields.
 *   - Linked steps → read the parent's checklist to sync date and completion.
 *
 * Timesheet entry events are not imported. No importer is passed, so
 * `timesheet_entry_*` deliveries are recorded as skipped. Hours are logged
 * in SEO Ops and pushed outbound.
 */
export const POST = createBasecampWebhookPost({
    expectedAccountId: process.env.BASECAMP_ACCOUNT_ID ?? '',
    now: () => new Date().toISOString(),
    provider: {
        isConfigured: isBasecampConfigured,
        getTodo: getBasecampTodo,
        readSteps: (projectId, parentId) => readBasecampTodoSteps(projectId, parentId, { signal: AbortSignal.timeout(5_000) }),
    },
    store: {
        async claimDelivery(delivery) {
            const admin = createAdminClient();
            const { error } = await admin
                .from('basecamp_webhook_deliveries')
                .insert({
                    event_id: delivery.eventId,
                    request_id: delivery.requestId,
                    kind: delivery.kind,
                    recording_id: delivery.recordingId,
                });
            if (!error) return 'new';
            if (error.code !== '23505') throw error;

            let receipt = await admin
                .from('basecamp_webhook_deliveries')
                .select('processed_at')
                .eq('event_id', delivery.eventId)
                .maybeSingle();
            if (receipt.error) throw receipt.error;
            if (!receipt.data) {
                receipt = await admin
                    .from('basecamp_webhook_deliveries')
                    .select('processed_at')
                    .eq('request_id', delivery.requestId)
                    .maybeSingle();
                if (receipt.error) throw receipt.error;
            }
            return receipt.data?.processed_at ? 'processed' : 'retry';
        },
        async markDeliveryProcessed(eventId, result) {
            const { error } = await createAdminClient()
                .from('basecamp_webhook_deliveries')
                .update({
                    processed_at: new Date().toISOString(),
                    result,
                })
                .eq('event_id', eventId);
            if (error) throw error;
        },
        getTaskByTodoId: todoId => findLinkedTodoTask(createAdminClient(), todoId),
    },
    syncTodoFields: (...args) => createTodoSyncWriter(createAdminClient())(...args),
});
