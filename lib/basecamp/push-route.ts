import { basecampDueDateOwner } from './due-date-owner';
import {
    authorizeBasecampProject,
    type BasecampProjectAccessSource,
} from './project-access.ts';
import { isBasecampRecordingConflict } from './task-recording-conflict.ts';
import {
    BASECAMP_STEP_MATCH_CONFLICT,
    groupByStepTitle,
    normalizeStepTitle,
    stepsForTodo,
    type BasecampTodoStep,
} from './todo-steps.ts';

type TaskAuthorization =
    | {
        ok: true;
        userId: string;
        actorName: string;
        organizationId: string;
        clientId: string;
        taskId: string;
        role: 'owner' | 'admin' | 'member' | 'viewer';
        canManageIntegrations: boolean;
    }
    | { ok: false; status: number; error: string };

interface CanonicalTask {
    id: string;
    organizationId: string;
    clientId: string;
    title: string;
    description?: string | null;
    dueDate?: string | null;
    status: string;
    basecampTodoId?: string | number | null;
    basecampProjectId?: string | number | null;
    configuredProjectId?: string | number | null;
    configuredTodolistId?: string | number | null;
    syncEnabled: boolean;
    assigneePersonIds: number[];
    completionSubscriberPersonIds: number[];
}

interface CanonicalSubtask {
    id: string;
    title: string;
    status?: string;
    basecampTodoId?: string | number | null;
}

interface PushStore {
    getTask(taskId: string, organizationId: string, clientId: string): Promise<CanonicalTask | null>;
    listSubtasks?(taskId: string, organizationId: string, clientId: string): Promise<CanonicalSubtask[]>;
    listLinkedStepIds?(projectId: string, stepIds: string[]): Promise<string[]>;
    updateTaskLink(
        taskId: string,
        organizationId: string,
        clientId: string,
        projectId: string,
        todoId: string,
        syncedAt: string,
    ): Promise<{ code: string; message: string } | null>;
    markTaskSynced(
        taskId: string,
        organizationId: string,
        clientId: string,
        syncedAt: string,
    ): Promise<string | null>;
}

interface Provider {
    isConfigured(): boolean;
    getTodo(projectId: string, todoId: string): Promise<{ id: string | number; supportsSubtasks?: boolean } | null>;
    listTodolists(projectId: string): Promise<Array<{ id: string | number }>>;
    createTodo(
        projectId: string,
        todolistId: string,
        params: {
            content: string;
            dueOn?: string;
            description?: string;
            assigneePersonIds?: number[];
            completionSubscriberPersonIds?: number[];
        },
    ): Promise<{ id: string | number; appUrl: string; supportsSubtasks?: boolean } | null>;
    listSteps?(projectId: string, parentTodoId: string): Promise<BasecampTodoStep[]>;
    createStep?(
        projectId: string,
        parentTodoId: string,
        title: string,
    ): Promise<{ id: string | number } | null>;
    /**
     * What the stored Basecamp id is inside this project.
     * Absent providers keep the older to-do read.
     */
    recordingKind?(projectId: string, recordingId: string): Promise<'todo' | 'step' | null>;
    completeTodo(projectId: string, todoId: string): Promise<boolean>;
    reopenTodo(projectId: string, todoId: string): Promise<boolean>;
    completeStep?(projectId: string, stepId: string): Promise<boolean>;
    reopenStep?(projectId: string, stepId: string): Promise<boolean>;
    createComment(projectId: string, todoId: string, content: string): Promise<number | null>;
    updateTodoDueDate(projectId: string, todoId: string, dueOn: string | null): Promise<boolean>;
    updateTodoAssignees(projectId: string, todoId: string, personIds: number[]): Promise<boolean>;
}

interface Dependencies {
    authorizeTask(taskId: unknown): Promise<TaskAuthorization>;
    createStore(): PushStore;
    createAccessSource(): BasecampProjectAccessSource;
    provider: Provider;
    /**
     * Move this task's project-timesheet entries onto the to-do just linked.
     * Absent in tests that only care about the to-do itself.
     */
    rehomeProjectTime?(input: {
        taskId: string;
        organizationId: string;
        projectId: string;
        todoId: string;
    }): Promise<{ failed: number }>;
    now(): string;
}

function json(body: unknown, status = 200) {
    return Response.json(body, { status });
}

function numericId(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const normalized = String(value).trim();
    return /^\d+$/.test(normalized) ? normalized : null;
}

/**
 * A stored id is a to-do or a step. Without `recordingKind`, the only check
 * is the to-do read, which is how a step id used to be refused.
 */
async function linkedRecordingKind(
    provider: Provider,
    projectId: string,
    recordingId: string,
): Promise<'todo' | 'step' | null> {
    if (provider.recordingKind) return provider.recordingKind(projectId, recordingId);
    const todo = await provider.getTodo(projectId, recordingId);
    return todo && String(todo.id) === recordingId ? 'todo' : null;
}

/** Mark the recording this push just created or reused. A step is not a to-do. */
async function completeRecording(
    provider: Provider,
    projectId: string,
    recordingId: string,
    kind: 'todo' | 'step',
): Promise<boolean> {
    if (kind === 'step') {
        if (!provider.completeStep) return false;
        return provider.completeStep(projectId, recordingId);
    }
    return provider.completeTodo(projectId, recordingId);
}

/**
 * Time that synced before this to-do existed is still on the project timesheet.
 * A failure here is partial: the to-do is saved, and the next send tries again.
 */
async function moveProjectTime(
    dependencies: Dependencies,
    task: CanonicalTask,
    projectId: string,
    todoId: string,
): Promise<Response | null> {
    if (!dependencies.rehomeProjectTime) return null;
    try {
        const result = await dependencies.rehomeProjectTime({
            taskId: task.id,
            organizationId: task.organizationId,
            projectId,
            todoId,
        });
        if (result.failed > 0) {
            return json({
                success: false,
                partial: true,
                todoId,
                error: 'Basecamp time could not be moved onto the to-do',
            }, 502);
        }
        return null;
    } catch {
        return json({
            success: false,
            partial: true,
            todoId,
            error: 'Basecamp time could not be moved onto the to-do',
        }, 502);
    }
}

export function createBasecampPushPost(dependencies: Dependencies) {
    return async function postBasecampPush(req: Request): Promise<Response> {
        try {
            const body = await req.json() as Record<string, unknown>;
            const action = typeof body.action === 'string' ? body.action : '';
            if (!action || !body.taskId) return json({ error: 'action and taskId are required' }, 400);

            const authorization = await dependencies.authorizeTask(body.taskId);
            if (!authorization.ok) {
                return json({ error: authorization.error }, authorization.status);
            }

            const store = dependencies.createStore();
            const task = await store.getTask(
                authorization.taskId,
                authorization.organizationId,
                authorization.clientId,
            );
            if (!task) return json({ error: 'Task not found' }, 404);

            const isCreate = action === 'create_todo';
            const configuredProjectId = numericId(task.configuredProjectId);
            const linkedProjectId = numericId(task.basecampProjectId);
            if (!isCreate && linkedProjectId !== configuredProjectId) {
                return json({ error: 'Task Basecamp link does not match its client configuration' }, 409);
            }
            const projectId = configuredProjectId;
            if (!projectId || (isCreate && !task.syncEnabled)) {
                return json({ error: 'Task has no authorized Basecamp project' }, 409);
            }

            const projectAccess = await authorizeBasecampProject(
                {
                    userId: authorization.userId,
                    organizationId: authorization.organizationId,
                    projectId,
                },
                dependencies.createAccessSource(),
            );
            if (!projectAccess.ok) {
                return json({ error: projectAccess.error }, projectAccess.status);
            }

            if (!dependencies.provider.isConfigured()) {
                return json({ error: 'Basecamp not configured', configured: false }, 503);
            }

            if (isCreate) {
                const todolistId = numericId(task.configuredTodolistId);
                if (!todolistId) return json({ error: 'Task has no authorized Basecamp todolist' }, 409);
                const todolists = await dependencies.provider.listTodolists(projectId);
                if (!todolists.some(list => String(list.id) === todolistId)) {
                    return json({ error: 'Todolist is not authorized' }, 403);
                }

                const existingTodoId = linkedProjectId === projectId
                    ? numericId(task.basecampTodoId)
                    : null;
                if (existingTodoId) {
                    const kind = await linkedRecordingKind(dependencies.provider, projectId, existingTodoId);
                    // A subtask already linked as a step must not be created again as a to-do.
                    if (kind === 'step') {
                        if (task.status === 'done') {
                            const completed = await completeRecording(
                                dependencies.provider,
                                projectId,
                                existingTodoId,
                                'step',
                            );
                            if (!completed) {
                                return json({
                                    success: false,
                                    partial: true,
                                    todoId: existingTodoId,
                                    error: 'Basecamp completion failed',
                                }, 502);
                            }
                        }
                        return json({ success: true, todoId: existingTodoId });
                    }
                    if (kind !== 'todo') return json({ error: 'Linked Basecamp todo is not authorized' }, 403);
                }
                const existingTodo = existingTodoId
                    ? await dependencies.provider.getTodo(projectId, existingTodoId)
                    : null;
                if (existingTodoId && (!existingTodo || String(existingTodo.id) !== existingTodoId)) {
                    return json({ error: 'Linked Basecamp todo is not authorized' }, 403);
                }

                const created = existingTodoId
                    ? { id: existingTodoId, appUrl: '', supportsSubtasks: existingTodo?.supportsSubtasks }
                    : await dependencies.provider.createTodo(projectId, todolistId, {
                        content: task.title,
                        dueOn: task.dueDate || undefined,
                        description: task.description || undefined,
                        assigneePersonIds: task.assigneePersonIds.length > 0
                            ? task.assigneePersonIds
                            : undefined,
                        completionSubscriberPersonIds: task.completionSubscriberPersonIds.length > 0
                            ? task.completionSubscriberPersonIds
                            : undefined,
                    });
                const subtaskSummary: { subtasksPreserved?: number; subtasksSkipped?: number; reason?: string } = {};
                if (created) {
                    // A retry after a partial subtask failure must reuse the linked
                    // parent rather than duplicate it in Basecamp.
                    if (!existingTodoId) {
                        const updateError = await store.updateTaskLink(
                            task.id,
                            task.organizationId,
                            task.clientId,
                            projectId,
                            String(created.id),
                            dependencies.now(),
                        );
                        if (isBasecampRecordingConflict(updateError)) {
                            return json({ error: 'This Basecamp to-do is already linked to a task.' }, 409);
                        }
                        if (updateError) return json({ error: updateError.message }, 500);
                    }

                    const moved = await moveProjectTime(dependencies, task, projectId, String(created.id));
                    if (moved) return moved;

                    const subtasks = await store.listSubtasks?.(
                        task.id,
                        task.organizationId,
                        task.clientId,
                    ) ?? [];
                    // A child that already has a Basecamp id keeps that recording.
                    // Imported steps store the step's recording id in the same
                    // column this push writes after it creates one. Creating a
                    // step would duplicate the checklist item, and rewriting
                    // the id would drop the imported one.
                    const preserved = subtasks.filter(subtask => numericId(subtask.basecampTodoId));
                    const unlinked = subtasks.filter(subtask => !numericId(subtask.basecampTodoId));
                    if (preserved.length > 0) subtaskSummary.subtasksPreserved = preserved.length;
                    // Undefined means the recording did not say. False means this
                    // to-do does not accept nested subtasks; the parent still ships.
                    if (unlinked.length > 0 && created.supportsSubtasks === false) {
                        if (task.status === 'done') {
                            const completed = await completeRecording(
                                dependencies.provider,
                                projectId,
                                String(created.id),
                                'todo',
                            );
                            if (!completed) {
                                return json({
                                    success: false,
                                    partial: true,
                                    todoId: created.id,
                                    error: 'Basecamp completion failed',
                                    subtasksSkipped: unlinked.length,
                                    ...subtaskSummary,
                                }, 502);
                            }
                        }
                        return json({
                            success: true,
                            todoId: created.id,
                            subtasksSkipped: unlinked.length,
                            ...subtaskSummary,
                        });
                    }

                    let stepsByTitle = new Map<string, BasecampTodoStep[]>();
                    const subtasksByTitle = groupByStepTitle(unlinked);
                    const linkedStepIds = new Set(preserved.map(subtask => numericId(subtask.basecampTodoId)));
                    if (existingTodoId && unlinked.length > 0 && dependencies.provider.createStep) {
                        const steps = await dependencies.provider.listSteps?.(projectId, existingTodoId).catch(() => null);
                        if (!steps) {
                            return json({
                                success: false,
                                partial: true,
                                todoId: created.id,
                                error: 'Basecamp subtasks could not be read',
                                ...subtaskSummary,
                            }, 502);
                        }
                        stepsByTitle = groupByStepTitle(stepsForTodo(steps, existingTodoId));
                        const candidateIds = [...subtasksByTitle].flatMap(([title, candidates]) => {
                            const matches = stepsByTitle.get(title);
                            return candidates.length === 1 && matches?.length === 1 ? [String(matches[0].id)] : [];
                        });
                        if (candidateIds.length > 0) {
                            if (!store.listLinkedStepIds) throw new Error('Basecamp step link lookup is unavailable');
                            for (const id of await store.listLinkedStepIds(projectId, candidateIds)) linkedStepIds.add(id);
                        }
                    }

                    const createdStepIds = new Map<string, string>();
                    if (unlinked.length > 0 && dependencies.provider.createStep) {
                        for (const subtask of unlinked) {
                            const title = normalizeStepTitle(subtask.title);
                            const matches = stepsByTitle.get(title) ?? [];
                            const match = matches[0];
                            // Skip ambiguous or already-linked matches without choosing an owner
                            // or creating a duplicate. A unique, free match only gets a local link.
                            if (match && (matches.length > 1 || (subtasksByTitle.get(title)?.length ?? 0) > 1
                                || linkedStepIds.has(String(match.id)))) {
                                subtaskSummary.subtasksSkipped = (subtaskSummary.subtasksSkipped ?? 0) + 1;
                                subtaskSummary.reason = BASECAMP_STEP_MATCH_CONFLICT;
                                continue;
                            }
                            const step = match ?? await dependencies.provider.createStep(
                                projectId,
                                String(created.id),
                                subtask.title,
                            );
                            if (!step) {
                                return json({
                                    success: false,
                                    partial: true,
                                    todoId: created.id,
                                    error: `Basecamp subtask sync failed: ${subtask.title}`,
                                    ...subtaskSummary,
                                }, 502);
                            }
                            const stepLinkError = await store.updateTaskLink(
                                subtask.id,
                                task.organizationId,
                                task.clientId,
                                projectId,
                                String(step.id),
                                dependencies.now(),
                            );
                            if (isBasecampRecordingConflict(stepLinkError)) {
                                subtaskSummary.subtasksSkipped = (subtaskSummary.subtasksSkipped ?? 0) + 1;
                                subtaskSummary.reason = BASECAMP_STEP_MATCH_CONFLICT;
                                continue;
                            }
                            if (stepLinkError) return json({ error: stepLinkError.message }, 500);
                            // Only newly created, successfully linked steps get completion sync here.
                            if (!match) createdStepIds.set(subtask.id, String(step.id));
                        }
                    }
                    for (const subtask of subtasks) {
                        if (subtask.status !== 'done') continue;
                        const stepId = createdStepIds.get(subtask.id) ?? numericId(subtask.basecampTodoId);
                        if (!stepId) continue;
                        const knownKind = createdStepIds.has(subtask.id) ? 'step' as const : undefined;
                        const stepKind = knownKind ?? await linkedRecordingKind(dependencies.provider, projectId, stepId);
                        if (!stepKind) {
                            return json({
                                success: false,
                                partial: true,
                                todoId: created.id,
                                error: 'Basecamp completion failed',
                                ...subtaskSummary,
                            }, 502);
                        }
                        const completed = await completeRecording(dependencies.provider, projectId, stepId, stepKind);
                        if (!completed) {
                            return json({
                                success: false,
                                partial: true,
                                todoId: created.id,
                                error: 'Basecamp completion failed',
                                ...subtaskSummary,
                            }, 502);
                        }
                    }
                    if (task.status === 'done') {
                        const completed = await completeRecording(
                            dependencies.provider,
                            projectId,
                            String(created.id),
                            'todo',
                        );
                        if (!completed) {
                            return json({
                                success: false,
                                partial: true,
                                todoId: created.id,
                                error: 'Basecamp completion failed',
                                ...subtaskSummary,
                            }, 502);
                        }
                    }
                }
                return json({ success: Boolean(created), todoId: created?.id, ...subtaskSummary });
            }

            const todoId = numericId(task.basecampTodoId);
            if (!todoId) return json({ error: 'Task has no authorized Basecamp todo' }, 409);

            if (action === 'complete_todo' || action === 'reopen_todo') {
                const kind = await linkedRecordingKind(dependencies.provider, projectId, todoId);
                if (!kind) return json({ error: 'Basecamp todo is not authorized' }, 403);
                const completing = action === 'complete_todo';
                let success = false;
                if (kind === 'step') {
                    const run = completing
                        ? dependencies.provider.completeStep
                        : dependencies.provider.reopenStep;
                    if (!run) return json({ error: 'Basecamp step completion is not available' }, 500);
                    success = await run(projectId, todoId);
                } else {
                    success = completing
                        ? await dependencies.provider.completeTodo(projectId, todoId)
                        : await dependencies.provider.reopenTodo(projectId, todoId);
                }
                if (success) {
                    const updateError = await store.markTaskSynced(
                        task.id,
                        task.organizationId,
                        task.clientId,
                        dependencies.now(),
                    );
                    if (updateError) return json({ error: updateError }, 500);
                }
                return json({ success });
            }

            const providerTodo = await dependencies.provider.getTodo(projectId, todoId);
            if (!providerTodo || String(providerTodo.id) !== todoId) {
                return json({ error: 'Basecamp todo is not authorized' }, 403);
            }

            let success = false;
            let commentId: number | null = null;
            switch (action) {
                case 'create_comment': {
                    const content = typeof body.content === 'string' ? body.content.trim() : '';
                    if (!content) return json({ error: 'Comment content required' }, 400);
                    commentId = await dependencies.provider.createComment(projectId, todoId, content);
                    return json({ success: Boolean(commentId), commentId });
                }
                case 'update_todo_due_date':
                    if (basecampDueDateOwner() === 'basecamp_after_create') {
                        return json({ success: true, skipped: 'basecamp owns due date' });
                    }
                    success = await dependencies.provider.updateTodoDueDate(
                        projectId,
                        todoId,
                        task.dueDate || null,
                    );
                    break;
                case 'update_todo_assignees':
                    success = await dependencies.provider.updateTodoAssignees(
                        projectId,
                        todoId,
                        task.assigneePersonIds,
                    );
                    break;
                default:
                    return json({ error: `Unknown action: ${action}` }, 400);
            }

            if (success) {
                const updateError = await store.markTaskSynced(
                    task.id,
                    task.organizationId,
                    task.clientId,
                    dependencies.now(),
                );
                if (updateError) return json({ error: updateError }, 500);
            }
            return json({ success });
        } catch {
            return json({ error: 'Unable to update Basecamp task' }, 500);
        }
    };
}
