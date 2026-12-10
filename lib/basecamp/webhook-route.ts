import {
    applyBasecampTodoToTask,
    basecampCompletionStatus,
    hasBasecampTodoFields,
    type BasecampTodoFields,
    type LinkedTodoTask,
    type SaveTodoSync,
} from './todo-sync';

import { basecampTodoSyncOptions } from './todo-sync-options';
import { readLinkedBasecampRecording, type ReadSteps } from './todo-sync-reader';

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

interface Dependencies {
    expectedAccountId: string;
    now(): string;
    store: WebhookStore;
    provider: {
        isConfigured(): boolean;
        getTodo(
            projectId: string,
            todoId: string,
        ): Promise<({ id: string | number; completed: boolean } & Partial<BasecampTodoFields>) | null>;
        readSteps: ReadSteps;
    };
    syncTodoFields: SaveTodoSync;
}

interface ParsedPayload {
    eventId: string;
    kind: string;
    recordingId: string;
    recordingUrl: string;
    isStep: boolean;
    actorName: string;
}

function json(body: unknown, status = 200) {
    return Response.json(body, { status });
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

    const creator = payload.creator;
    const actorName = creator && typeof creator === 'object' && !Array.isArray(creator)
        && typeof (creator as Record<string, unknown>).name === 'string'
        ? String((creator as Record<string, unknown>).name)
        : 'Basecamp';

    return { eventId, kind, recordingId, recordingUrl, isStep: recordingObject.type === 'Kanban::Step', actorName };
}

function hasCanonicalRecordingUrl(
    recordingUrl: string,
    accountId: string,
    projectId: string,
    todoId: string,
    isStep: boolean,
) {
    try {
        const url = new URL(recordingUrl);
        if (url.protocol !== 'https:' || url.hostname !== '3.basecampapi.com') return false;
        if (isStep) {
            return url.pathname === `/${accountId}/subtasks/${todoId}.json`
                || url.pathname === `/${accountId}/buckets/${projectId}/recordings/${todoId}.json`;
        }
        return url.pathname === `/${accountId}/buckets/${projectId}/todos/${todoId}.json`;
    } catch {
        return false;
    }
}

export function createBasecampWebhookPost(dependencies: Dependencies) {
    return async function postBasecampWebhook(req: Request): Promise<Response> {
        const requestId = req.headers.get('x-request-id')?.trim() ?? '';
        if (
            req.headers.get('user-agent') !== BASECAMP_WEBHOOK_USER_AGENT
            || !UUID_PATTERN.test(requestId)
        ) {
            return json({ error: 'Invalid Basecamp delivery envelope' }, 401);
        }

        let payloadValue: unknown;
        try {
            payloadValue = await req.json();
        } catch {
            return json({ error: 'Invalid JSON' }, 400);
        }
        const payload = parsePayload(payloadValue);
        if (!payload) return json({ error: 'Invalid Basecamp webhook payload' }, 400);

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
            if (!syncFields && !syncStatus) {
                await dependencies.store.markDeliveryProcessed(payload.eventId, `skipped:${payload.kind}`);
                return json({ ok: true, skipped: payload.kind });
            }

            const task = await dependencies.store.getTaskByTodoId(payload.recordingId);
            if (!task) {
                await dependencies.store.markDeliveryProcessed(payload.eventId, 'skipped:no-linked-task');
                return json({ ok: true, skipped: 'no linked task' });
            }

            if (!dependencies.expectedAccountId || !dependencies.provider.isConfigured()) {
                return json({ error: 'Basecamp provider verification unavailable' }, 503);
            }
            if (
                task.basecampTodoId !== payload.recordingId
                || (payload.isStep && !task.parentTaskId)
                || !hasCanonicalRecordingUrl(
                    payload.recordingUrl,
                    dependencies.expectedAccountId,
                    task.basecampProjectId,
                    task.basecampTodoId,
                    payload.isStep,
                )
            ) {
                return json({ error: 'Basecamp delivery provenance mismatch' }, 403);
            }

            const read = await readLinkedBasecampRecording(task, {
                readSteps: dependencies.provider.readSteps,
                readTodo: async (projectId, todoId) => {
                    const todo = await dependencies.provider.getTodo(projectId, todoId);
                    return todo ? { ok: true, todo } : { ok: false, status: 503 };
                },
            }, payload.isStep ? 'step' : 'todo');
            if (!read.ok) return json({ error: 'Basecamp provider verification unavailable' }, 503);

            const recording = read.recording;
            const isStep = 'kind' in recording;
            if (syncFields && !isStep && !hasBasecampTodoFields(recording)) {
                return json({ error: 'Basecamp to-do fields unavailable' }, 503);
            }
            const { patch, changes } = syncFields && (isStep || hasBasecampTodoFields(recording))
                ? applyBasecampTodoToTask(task, recording, basecampTodoSyncOptions())
                : { patch: {}, changes: [] };
            const status = syncStatus
                ? basecampCompletionStatus(task, recording.completed, isStep ? 'reconcile' : 'webhook')
                : null;
            const completion = status && status !== 'plan-reopen' ? { status, logReopen: isStep } : undefined;
            if (changes.length || completion) {
                const changed = await dependencies.syncTodoFields(
                    task, patch, changes, dependencies.now(), payload.actorName, completion,
                );
                if (!changed) return json({ error: 'Linked task changed during sync' }, 503);
                const action = completion?.status === 'done' ? 'completed' : completion?.status === 'todo' ? 'reopened' : 'synced';
                await dependencies.store.markDeliveryProcessed(payload.eventId, action);
                return json({ ok: true, action, taskId: task.id });
            }

            if (status === 'plan-reopen') {
                await dependencies.store.markDeliveryProcessed(payload.eventId, 'skipped:plan-reopen');
                return json({ ok: true, skipped: 'plan reopen' });
            }
            await dependencies.store.markDeliveryProcessed(payload.eventId, syncStatus ? 'no-status-change' : 'no-field-change');
            return json({ ok: true, skipped: syncStatus ? 'no status change needed' : 'no field change needed' });
        } catch {
            return json({ error: 'Basecamp webhook processing failed' }, 500);
        }
    };
}
