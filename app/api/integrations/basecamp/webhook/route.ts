import { createAdminClient } from '@/lib/supabase/admin';
import { membersByBasecampPersonId } from '@/lib/supabase/timesheet-imports';
import {
    getBasecampTodo,
    isBasecampConfigured,
    readBasecampCommentRecording,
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
 * linked recording through the authenticated Basecamp API before changing state.
 *
 * Linked to-dos sync assignees, completion, schedule, and description, with reopen
 * support for non-plan tasks. Linked steps use the parent's checklist for
 * assignees, title, date, and completion. Comment creation and edits sync plain text
 * to the verified linked to-do.
 *
 * Hours are logged in SEO Ops and pushed outbound. The webhook skips
 * `timesheet_entry_*` deliveries and echoes of linked time log comments.
 */
export const POST = createBasecampWebhookPost({
    expectedAccountId: process.env.BASECAMP_ACCOUNT_ID ?? '',
    now: () => new Date().toISOString(),
    provider: {
        isConfigured: isBasecampConfigured,
        getTodo: getBasecampTodo,
        readSteps: (projectId, parentId) => readBasecampTodoSteps(projectId, parentId, { signal: AbortSignal.timeout(5_000) }),
        readComment: readBasecampCommentRecording,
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
    commentStore: {
        async isTimeLogComment(commentId) {
            const { data, error } = await createAdminClient()
                .from('time_logs')
                .select('id')
                .eq('basecamp_comment_id', commentId)
                .limit(1);
            if (error) throw error;
            return Boolean(data?.length);
        },
        async findByBasecampId(commentId) {
            const { data, error } = await createAdminClient()
                .from('task_comments')
                .select('id, task_id, organization_id')
                .eq('basecamp_comment_id', commentId)
                .limit(1)
                .maybeSingle();
            if (error) throw error;
            return data ? { id: data.id, taskId: data.task_id, organizationId: data.organization_id } : null;
        },
        async insert(comment) {
            const { error } = await createAdminClient()
                .from('task_comments')
                .insert({
                    organization_id: comment.organizationId,
                    task_id: comment.taskId,
                    author_id: null,
                    author_name: comment.authorName,
                    body: comment.body,
                    mentions: [],
                    basecamp_comment_id: comment.basecampCommentId,
                    created_at: comment.createdAt,
                });
            if (error?.code === '23505') return false;
            if (error) throw error;
            return true;
        },
        async updateBody(task, id, commentId, body, updatedAt) {
            const { data, error } = await createAdminClient()
                .from('task_comments')
                .update({ body, updated_at: updatedAt })
                .eq('id', id)
                .eq('organization_id', task.organizationId)
                .eq('task_id', task.id)
                .eq('basecamp_comment_id', commentId)
                .select('id')
                .maybeSingle();
            if (error) throw error;
            return Boolean(data);
        },
    },
    resolveAssignees: membersByBasecampPersonId,
    syncTodoFields: (...args) => createTodoSyncWriter(createAdminClient())(...args),
});
