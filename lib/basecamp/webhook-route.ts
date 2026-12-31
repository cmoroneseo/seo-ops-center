import { normalizeDescriptionText, taskDescriptionText } from '../tasks/description';
import type { readBasecampCommentRecording } from './api';
import { mappedAssigneeIds, personIdsOf } from './assignees';
import {
    applyBasecampTodoToTask,
    basecampCompletionStatus,
    hasBasecampTodoFields,
    type LinkedTodoTask,
    type SaveTodoSync,
    type TodoSyncChange,
} from './todo-sync';

import { basecampTodoSyncOptions } from './todo-sync-options';
import { readLinkedBasecampRecording, type ReadSteps, type TodoRecording } from './todo-sync-reader';

const COMPLETION_KINDS = new Set([
    'todo_completion_created',
    'todo_completed',
    'todo_changed',
]);

const REOPEN_KINDS = new Set([
    'todo_completion_destroyed',
    'todo_uncompleted',
]);

const TODO_FIELD_KINDS = new Set([
    'todo_rescheduled',
    'todo_scheduled',
    'todo_unscheduled',
    'todo_changed',
    'todo_description_changed',
]);

const COMMENT_KINDS = new Set(['comment_created', 'comment_content_changed']);

const BASECAMP_WEBHOOK_USER_AGENT = 'Basecamp3 Webhook';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface DeliveryReceipt {
    eventId: string;
    requestId: string;
    kind: string;
    recordingId: string;
}

interface WebhookStore {
    claimDelivery(delivery: DeliveryReceipt): Promise<'new' | 'retry' | 'processed'>;
    markDeliveryProcessed(eventId: string, result: string): Promise<void>;
    getTaskByTodoId(todoId: string): Promise<LinkedTodoTask | null>;
}

interface CommentStore {
    isTimeLogComment(commentId: string): Promise<boolean>;
    findByBasecampId(commentId: string): Promise<{ id: string; taskId: string; organizationId: string } | null>;
    insert(comment: {
        organizationId: string;
        taskId: string;
        authorName: string;
        body: string;
        basecampCommentId: string;
        createdAt: string;
    }): Promise<boolean>;
    updateBody(task: LinkedTodoTask, id: string, commentId: string, body: string, updatedAt: string): Promise<boolean>;
}

interface Dependencies {
    expectedAccountId: string;
    now(): string;
    store: WebhookStore;
    commentStore: CommentStore;
    provider: {
        isConfigured(): boolean;
        getTodo(projectId: string, todoId: string): Promise<TodoRecording | null>;
        readSteps: ReadSteps;
        readComment: typeof readBasecampCommentRecording;
    };
    resolveAssignees(organizationId: string, personIds: number[]): Promise<Map<number, string>>;
    syncTodoFields: SaveTodoSync;
}

interface ParsedPayload {
    eventId: string;
    kind: string;
    recordingId: string;
    recordingUrl: string;
    isStep: boolean;
    commentParentId: string | null;
    actorName: string;
}

function json(body: unknown, status = 200) {
    return Response.json(body, { status });
}

function rejectDelivery(status: number, reason: string, error: string) {
    console.warn('[Basecamp webhook] rejected delivery', reason);
    return json({ error }, status);
}

function numericId(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const normalized = String(value).trim();
    return /^\d+$/.test(normalized) ? normalized : null;
}

function parsePayload(value: unknown): ParsedPayload | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const payload = value as Record<string, unknown>;
    const recording = payload.recording;
    if (!recording || typeof recording !== 'object' || Array.isArray(recording)) return null;
    const recordingObject = recording as Record<string, unknown>;
    const eventId = numericId(payload.id);
    const recordingId = numericId(recordingObject.id);
    const kind = typeof payload.kind === 'string' ? payload.kind.trim() : '';
    const recordingUrl = typeof recordingObject.url === 'string' ? recordingObject.url : '';
    if (!eventId || !recordingId || !kind || !recordingUrl) return null;

    let commentParentId = null;
    if (recordingObject.type === 'Comment' && COMMENT_KINDS.has(kind)) {
        const parent = recordingObject.parent;
        commentParentId = parent && typeof parent === 'object' && 'id' in parent ? numericId(parent.id) : null;
        if (!commentParentId) return null;
    }

    const creator = payload.creator;
    const actorName = creator && typeof creator === 'object' && !Array.isArray(creator)
        && typeof (creator as Record<string, unknown>).name === 'string'
        ? String((creator as Record<string, unknown>).name)
        : 'Basecamp';

    return {
        eventId, kind, recordingId, recordingUrl, commentParentId, actorName,
        isStep: recordingObject.type === 'Kanban::Step',
    };
}

function hasCanonicalRecordingUrl(
    recordingUrl: string,
    accountId: string,
    projectId: string,
    recordingId: string,
    kind: 'step' | 'todo' | 'comment',
) {
    try {
        const url = new URL(recordingUrl);
        if (url.origin !== 'https://3.basecampapi.com' || url.username || url.password) return false;
        const bucket = `/${accountId}/buckets/${projectId}`;
        if (kind === 'step') {
            return url.pathname === `${bucket}/subtasks/${recordingId}.json`
                || url.pathname === `/${accountId}/subtasks/${recordingId}.json`
                || url.pathname === `${bucket}/recordings/${recordingId}.json`;
        }
        const collection = kind === 'comment' ? 'comments' : 'todos';
        return url.pathname === `${bucket}/${collection}/${recordingId}.json`;
    } catch {
        return false;
    }
}

async function syncComment(dependencies: Dependencies, payload: ParsedPayload, task: LinkedTodoTask) {
    const skip = async (reason: string) => {
        await dependencies.store.markDeliveryProcessed(payload.eventId, `skipped:${reason}`);
        return json({ ok: true, skipped: reason });
    };

    const commentId = payload.recordingId;
    const read = await dependencies.provider.readComment(task.basecampProjectId, commentId);
    if (!read.ok) {
        return rejectDelivery(503, 'comment-read-failed', 'Basecamp comment verification unavailable');
    }
    const { comment } = read;
    if (comment.id !== commentId || comment.parentId !== task.basecampTodoId) {
        return rejectDelivery(403, 'comment-link-mismatch', 'Basecamp comment provenance mismatch');
    }

    const store = dependencies.commentStore;
    if (await store.isTimeLogComment(commentId)) return skip('comment-echo');
    const body = normalizeDescriptionText(taskDescriptionText(comment.content));
    if (!body) return skip('empty-comment');

    const edited = payload.kind === 'comment_content_changed';
    const existing = await store.findByBasecampId(commentId);
    if (existing && (!edited || existing.taskId !== task.id || existing.organizationId !== task.organizationId)) {
        return skip('duplicate-comment');
    }

    const updated = existing && await store.updateBody(task, existing.id, commentId, body, dependencies.now());
    if (!updated) {
        const inserted = await store.insert({
            organizationId: task.organizationId,
            taskId: task.id,
            authorName: comment.creatorName ?? 'Basecamp',
            body,
            basecampCommentId: commentId,
            createdAt: comment.createdAt,
        });
        if (!inserted) return skip('duplicate-comment');
    }
    const action = edited ? 'comment-updated' : 'comment-imported';
    await dependencies.store.markDeliveryProcessed(payload.eventId, action);
    return json({ ok: true, action, taskId: task.id });
}

export function createBasecampWebhookPost(dependencies: Dependencies) {
    return async function postBasecampWebhook(req: Request): Promise<Response> {
        const requestId = req.headers.get('x-request-id')?.trim() ?? '';
        if (
            req.headers.get('user-agent') !== BASECAMP_WEBHOOK_USER_AGENT
            || !UUID_PATTERN.test(requestId)
        ) {
            return rejectDelivery(401, 'invalid-envelope', 'Invalid Basecamp delivery envelope');
        }

        let payloadValue: unknown;
        try {
            payloadValue = await req.json();
        } catch {
            return rejectDelivery(400, 'invalid-json', 'Invalid JSON');
        }
        const payload = parsePayload(payloadValue);
        if (!payload) return rejectDelivery(400, 'invalid-payload', 'Invalid Basecamp webhook payload');

        try {
            const claim = await dependencies.store.claimDelivery({
                eventId: payload.eventId,
                requestId,
                kind: payload.kind,
                recordingId: payload.recordingId,
            });
            if (claim === 'processed') {
                return json({ ok: true, skipped: 'duplicate' });
            }

            // Anything else, including timesheet_entry_*, is recorded as skipped.
            // Hours are logged in SEO Ops and pushed outbound, so this webhook
            // does not write time logs.
            // Step deliveries can use their recording type regardless of the event's
            // spelling. Only the authenticated parent checklist supplies state.
            const syncFields = payload.isStep || TODO_FIELD_KINDS.has(payload.kind);
            const syncStatus = payload.isStep || COMPLETION_KINDS.has(payload.kind) || REOPEN_KINDS.has(payload.kind);
            const assignmentChanged = payload.kind === (payload.isStep ? 'kanban_step_assignees_changed' : 'todo_assignment_changed');
            if (!payload.commentParentId && !syncFields && !syncStatus && !assignmentChanged) {
                await dependencies.store.markDeliveryProcessed(payload.eventId, `skipped:${payload.kind}`);
                return json({ ok: true, skipped: payload.kind });
            }

            const todoId = payload.commentParentId ?? payload.recordingId;
            const task = await dependencies.store.getTaskByTodoId(todoId);
            if (!task) {
                await dependencies.store.markDeliveryProcessed(payload.eventId, 'skipped:no-linked-task');
                return json({ ok: true, skipped: 'no linked task' });
            }

            if (!dependencies.expectedAccountId || !dependencies.provider.isConfigured()) {
                return rejectDelivery(503, 'provider-unconfigured', 'Basecamp provider verification unavailable');
            }
            const kind = payload.commentParentId ? 'comment' : payload.isStep ? 'step' : 'todo';
            if (
                task.basecampTodoId !== todoId
                || (payload.isStep && !task.parentTaskId)
                || !hasCanonicalRecordingUrl(
                    payload.recordingUrl,
                    dependencies.expectedAccountId,
                    task.basecampProjectId,
                    payload.recordingId,
                    kind,
                )
            ) {
                return rejectDelivery(403, 'url-or-link-mismatch', 'Basecamp delivery provenance mismatch');
            }
            if (kind === 'comment') return await syncComment(dependencies, payload, task);

            const read = await readLinkedBasecampRecording(task, {
                readSteps: dependencies.provider.readSteps,
                readTodo: async (projectId, todoId) => {
                    const todo = await dependencies.provider.getTodo(projectId, todoId);
                    return todo ? { ok: true, todo } : { ok: false, status: 503 };
                },
            }, payload.isStep ? 'step' : 'todo');
            if (!read.ok) {
                return rejectDelivery(503, 'recording-read-failed', 'Basecamp provider verification unavailable');
            }

            const recording = read.recording;
            const isStep = 'kind' in recording;
            if (syncFields && !isStep && !hasBasecampTodoFields(recording)) {
                return rejectDelivery(503, 'todo-fields-unavailable', 'Basecamp to-do fields unavailable');
            }
            const status = syncStatus
                ? basecampCompletionStatus(task, recording.completed, isStep ? 'reconcile' : 'webhook')
                : null;
            const completion = status && status !== 'plan-reopen' ? { status, logReopen: isStep } : undefined;
            const { patch, changes: fieldChanges } = applyBasecampTodoToTask(task, recording, basecampTodoSyncOptions(), {
                syncFields, completion: completion?.status,
            });
            let changes: TodoSyncChange[] = fieldChanges;
            const { assignees } = recording;
            if (Array.isArray(assignees) && (assignmentChanged || assignees.length > 0)) {
                const personIds = [...new Set(personIdsOf(assignees))];
                const members = personIds.length
                    ? await dependencies.resolveAssignees(task.organizationId, personIds)
                    : new Map<number, string>();
                for (const personId of personIds) {
                    if (!members.has(personId)) {
                        console.warn('[Basecamp webhook] skipped assignee', 'unknown-basecamp-person', personId);
                    }
                }
                const assigneeIds = mappedAssigneeIds(assignees, members);
                const current = new Set(task.assigneeIds);
                if (
                    (assignmentChanged || assigneeIds.length > 0)
                    && (assigneeIds.length !== current.size || assigneeIds.some(id => !current.has(id)))
                ) {
                    patch.assignee_ids = assigneeIds;
                    changes = [...fieldChanges, 'assignee_ids'];
                }
            }
            if (changes.length || completion) {
                const changed = await dependencies.syncTodoFields(
                    task, patch, changes, dependencies.now(), payload.actorName, completion,
                );
                if (!changed) return rejectDelivery(503, 'task-write-conflict', 'Linked task changed during sync');
                let action = changes.length === 1 && changes[0] === 'assignee_ids' ? 'assignees-synced' : 'synced';
                if (completion) action = completion.status === 'done' ? 'completed' : 'reopened';
                await dependencies.store.markDeliveryProcessed(payload.eventId, action);
                return json({ ok: true, action, taskId: task.id });
            }

            if (status === 'plan-reopen') {
                await dependencies.store.markDeliveryProcessed(payload.eventId, 'skipped:plan-reopen');
                return json({ ok: true, skipped: 'plan reopen' });
            }
            const statusOnly = syncStatus && !assignmentChanged;
            await dependencies.store.markDeliveryProcessed(payload.eventId, statusOnly ? 'no-status-change' : 'no-field-change');
            return json({ ok: true, skipped: statusOnly ? 'no status change needed' : 'no field change needed' });
        } catch {
            return rejectDelivery(500, 'processing-failed', 'Basecamp webhook processing failed');
        }
    };
}
