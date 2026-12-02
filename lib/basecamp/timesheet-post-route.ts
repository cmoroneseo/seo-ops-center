import {
    authorizeBasecampProject,
    type BasecampProjectAccessSource,
} from './project-access.ts';

type TimeLogAuthorization =
    | {
        ok: true;
        userId: string;
        actorName: string;
        organizationId: string;
        clientId: string | null;
        timeLogId: string;
        organizationIsInternal: boolean;
        role: 'owner' | 'admin' | 'member' | 'viewer';
        canManageIntegrations: boolean;
    }
    | { ok: false; status: number; error: string };

export interface CanonicalTimeLog {
    id: string;
    organizationId: string;
    clientId: string | null;
    userId: string | null;
    taskId: string | null;
    date: string;
    hours: number;
    description: string | null;
    status: string;
    basecampEntryId: string | number | null;
    basecampRecordingId: string | number | null;
    selectedBasecampProjectId: string | number | null;
    configuredProjectId: string | number | null;
    syncEnabled: boolean;
    timesheetEnabled: boolean;
    cachedRecordingId: string | number | null;
    taskBasecampTodoId: string | number | null;
    taskBasecampProjectId: string | number | null;
    /** Set when this time log is on a subtask. The parent's to-do is the timesheet target. */
    parentTaskId?: string | null;
    parentBasecampTodoId?: string | number | null;
    parentBasecampProjectId?: string | number | null;
    /** Lets the comment recognize a description that is only the title fallback. */
    taskTitle?: string | null;
    personId: number | null;
    basecampSyncError?: string | null;
    /** 'seo_pm', or the provider this work was imported from. */
    source?: string | null;
    /** Written by every import path, including those that learn no entry id. */
    importFingerprint?: string | null;
    clientCustomFields?: Record<string, unknown>;
}

export interface AdoptableTimesheetEntry {
    id: string | number;
    date?: string | null;
    hours?: string | number | null;
    description?: string | null;
    parent?: { id: string | number; type?: string } | null;
}

export interface AdoptableTimesheetTarget {
    recordingId: string;
    date: string;
    hours: number;
    description: string | null;
}

function normalizedDescription(value: string | null | undefined): string {
    return (value ?? '').trim();
}

function decimalHours(value: string | number | null | undefined): number | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const hours = Number(value);
    return Number.isFinite(hours) ? Math.round(hours * 100) / 100 : null;
}

/**
 * Recovers from a create whose response was lost: an entry already sitting under
 * the authorized recording with this log's exact date, hours, and description,
 * claimed by no other local time log, is adopted instead of duplicated. Provider
 * IDs are only ever read from server-resolved provenance, never from the caller.
 */
export function selectAdoptableTimesheetEntry(
    candidates: AdoptableTimesheetEntry[],
    target: AdoptableTimesheetTarget,
    claimedEntryIds: Iterable<string | number | null | undefined>,
): string | null {
    const recordingId = numericId(target.recordingId);
    const targetHours = decimalHours(target.hours);
    if (!recordingId || targetHours === null) return null;

    const claimed = new Set(
        [...claimedEntryIds]
            .map(entryId => numericId(entryId))
            .filter((entryId): entryId is string => entryId !== null),
    );
    const targetDescription = normalizedDescription(target.description);

    const matches = candidates.filter(candidate => (
        numericId(candidate.parent?.id ?? null) === recordingId
        && String(candidate.date ?? '').slice(0, 10) === target.date.slice(0, 10)
        && decimalHours(candidate.hours) === targetHours
        && normalizedDescription(candidate.description) === targetDescription
        && numericId(candidate.id) !== null
        && !claimed.has(numericId(candidate.id)!)
    ));

    // Several unclaimed identical entries mean earlier lost responses already
    // duplicated this log. Adopting the oldest stops the duplication growing.
    return matches
        .map(candidate => numericId(candidate.id)!)
        .sort((left, right) => Number(left) - Number(right))[0] ?? null;
}

/**
 * Decides whether a completed sync should refresh the cached project-timesheet
 * recording on the client (clients.custom_fields.basecamp_timesheet_recording_id).
 *
 * That cache only exists to let resolveRecording skip rediscovery of the
 * PROJECT-LEVEL timesheet recording. A task-linked sync resolves to the task's
 * to-do id instead, so caching that here would make the next NON-task sync read
 * a stale to-do as its candidate and attach project time to the wrong recording.
 * Returns a merge patch (never a full custom_fields object, so concurrent keys
 * survive) or null when there is nothing safe to cache.
 */
export function planTimesheetRecordingCacheWrite(
    log: Pick<CanonicalTimeLog, 'clientId' | 'taskBasecampTodoId'>,
    recordingId: string | number | null,
): { patch: { basecamp_timesheet_recording_id: number } } | null {
    if (!log.clientId) return null;
    const recording = numericId(recordingId);
    if (!recording) return null;
    const taskTodoId = numericId(log.taskBasecampTodoId);
    if (taskTodoId !== null && taskTodoId === recording) return null;
    return { patch: { basecamp_timesheet_recording_id: Number(recording) } };
}

interface RecordingCacheMergeArguments {
    p_client_id: string;
    p_organization_id: string;
    p_patch: { basecamp_timesheet_recording_id: number };
}

export async function persistTimesheetRecordingCache(
    log: Pick<CanonicalTimeLog, 'organizationId' | 'clientId' | 'taskBasecampTodoId'>,
    recordingId: string | number | null,
    merge: (
        args: RecordingCacheMergeArguments,
    ) => PromiseLike<{ error: unknown }>,
): Promise<void> {
    const cacheWrite = planTimesheetRecordingCacheWrite(log, recordingId);
    if (!cacheWrite || !log.clientId) return;

    const { error } = await merge({
        p_client_id: log.clientId,
        p_organization_id: log.organizationId,
        p_patch: cacheWrite.patch,
    });
    if (error) throw error;
}

export interface AuthorizedTimeLogContext {
    authorization: Extract<TimeLogAuthorization, { ok: true }>;
    log: CanonicalTimeLog;
    projectId: string | null;
    recordingId: string | null;
    entryId: string | null;
}

export type RecordingCandidateKind = 'task-todo' | 'project-timesheet';

interface TimesheetRecordingProvider {
    getTodo(
        projectId: string,
        todoId: string,
    ): Promise<{ id: string | number } | null>;
    findProjectTimesheetRecordingId(projectId: string): Promise<string | number | null>;
}

/**
 * Verifies a recording candidate according to where it came from. A task link
 * may intentionally target a to-do. The client cache may only target the
 * project-level timesheet recording; if that cache points at a to-do, discard
 * it and rediscover the project recording so the next successful sync heals it.
 */
export async function resolveBasecampTimesheetRecording(
    projectId: string,
    candidateRecordingId: string | null,
    candidateKind: RecordingCandidateKind,
    provider: TimesheetRecordingProvider,
): Promise<string | null> {
    let candidate = numericId(candidateRecordingId);
    if (candidate) {
        const todo = await provider.getTodo(projectId, candidate);
        const isMatchingTodo = numericId(todo?.id) === candidate;
        if (candidateKind === 'task-todo') return isMatchingTodo ? candidate : null;
        if (isMatchingTodo) candidate = null;
    } else if (candidateKind === 'task-todo') {
        return null;
    }

    const projectRecording = numericId(
        await provider.findProjectTimesheetRecordingId(projectId),
    );
    if (!projectRecording) return null;
    return !candidate || candidate === projectRecording ? projectRecording : null;
}

export const SEND_TASK_TO_BASECAMP_FIRST = 'Send the task to Basecamp first';

export const NO_TIMESHEET_RECORDING = 'No verified Basecamp timesheet recording is available';

/**
 * A task with no Basecamp to-do cannot land on a project that also has no
 * timesheet. The useful next step is to create the to-do, not to retry the
 * same missing recording.
 */
export function timesheetRecordingFailureMessage(
    log: Pick<CanonicalTimeLog, 'taskBasecampTodoId'>,
): string {
    return numericId(log.taskBasecampTodoId) ? NO_TIMESHEET_RECORDING : SEND_TASK_TO_BASECAMP_FIRST;
}

interface Dependencies {
    authorizeTimeLog(timeLogId: unknown): Promise<TimeLogAuthorization>;
    createStore(): {
        getTimeLog(
            timeLogId: string,
            organizationId: string,
            clientId: string | null,
        ): Promise<CanonicalTimeLog | null>;
    };
    createAccessSource(): BasecampProjectAccessSource;
    verifyEntry(
        projectId: string,
        entryId: string,
    ): Promise<{ entryId: string; recordingId: string } | null>;
    resolveRecording(
        projectId: string,
        candidateRecordingId: string | null,
        candidateKind: RecordingCandidateKind,
    ): Promise<string | null>;
    /**
     * Persist a setup rejection that returns before provider work. Optional so
     * callers that only care about the HTTP answer can omit it.
     */
    recordSyncError?(input: {
        timeLogId: string;
        organizationId: string;
        message: string;
    }): Promise<void>;
    performAuthorized(
        body: Record<string, unknown>,
        context: AuthorizedTimeLogContext,
    ): Promise<Response>;
}

function json(body: unknown, status = 200) {
    return Response.json(body, { status });
}

export function numericId(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const normalized = String(value).trim();
    return /^\d+$/.test(normalized) ? normalized : null;
}

export interface TimesheetTaskLink {
    todoId: string | null;
    projectId: string | null;
    /**
     * Time on a subtask must not fall through to the project timesheet.
     * A step id is not a timesheet recording. The parent to-do is.
     */
    subtask: boolean;
}

/**
 * Where a time entry attaches in Basecamp.
 * A top-level task uses its own to-do. A subtask uses the parent to-do when
 * that parent is linked, and otherwise its own to-do only when the parent
 * has none. Either way a subtask does not use the project-level timesheet.
 */
export function timesheetTaskLink(log: Pick<
    CanonicalTimeLog,
    'taskBasecampTodoId' | 'taskBasecampProjectId' | 'parentTaskId' | 'parentBasecampTodoId' | 'parentBasecampProjectId'
>): TimesheetTaskLink {
    const ownTodo = numericId(log.taskBasecampTodoId);
    const ownProject = numericId(log.taskBasecampProjectId);
    if (!log.parentTaskId) {
        return { todoId: ownTodo, projectId: ownProject, subtask: false };
    }
    const parentTodo = numericId(log.parentBasecampTodoId);
    const parentProject = numericId(log.parentBasecampProjectId);
    if (parentTodo && parentProject) {
        return { todoId: parentTodo, projectId: parentProject, subtask: true };
    }
    if (ownTodo && ownProject) {
        return { todoId: ownTodo, projectId: ownProject, subtask: true };
    }
    return { todoId: null, projectId: parentProject ?? ownProject, subtask: true };
}

export function createBasecampTimesheetPost(dependencies: Dependencies) {
    return async function postBasecampTimesheet(req: Request): Promise<Response> {
        try {
            const body = await req.json() as Record<string, unknown>;
            const action = typeof body.action === 'string' ? body.action : '';
            if ((action !== 'sync' && action !== 'remove') || !body.timeLogId) {
                return json({ error: 'Valid action and timeLogId are required' }, 400);
            }

            const authorization = await dependencies.authorizeTimeLog(body.timeLogId);
            if (!authorization.ok) {
                return json({ error: authorization.error }, authorization.status);
            }

            const log = await dependencies.createStore().getTimeLog(
                authorization.timeLogId,
                authorization.organizationId,
                authorization.clientId,
            );
            if (!log) return json({ error: 'Time log not found' }, 404);

            const rejectSetup = async (message: string, status = 409) => {
                if (action === 'sync' && status === 409 && dependencies.recordSyncError) {
                    await dependencies.recordSyncError({
                        timeLogId: log.id,
                        organizationId: log.organizationId,
                        message,
                    });
                }
                return json({ error: message }, status);
            };

            let projectId: string | null;
            let recordingId: string | null = null;
            let recordingCandidateKind: RecordingCandidateKind = 'project-timesheet';
            if (log.clientId) {
                projectId = numericId(log.configuredProjectId);
                if (!projectId) {
                    return rejectSetup('Time log has no authorized Basecamp project');
                }
                if (action === 'sync' && (!log.syncEnabled || !log.timesheetEnabled)) {
                    const reason = 'timesheet sync not enabled for this client';
                    if (dependencies.recordSyncError) {
                        await dependencies.recordSyncError({
                            timeLogId: log.id,
                            organizationId: log.organizationId,
                            message: reason,
                        });
                    }
                    return json({ skipped: true, reason });
                }

                const link = timesheetTaskLink(log);
                const taskProjectId = link.projectId;
                const taskTodoId = link.todoId;
                if (taskProjectId && taskProjectId !== projectId) {
                    return rejectSetup('Task Basecamp link does not match client configuration');
                }
                if (action === 'sync') {
                    if (taskProjectId === projectId && taskTodoId) {
                        recordingId = taskTodoId;
                        recordingCandidateKind = 'task-todo';
                    } else if (link.subtask) {
                        recordingCandidateKind = 'task-todo';
                    }
                    if (!recordingId && recordingCandidateKind !== 'task-todo') {
                        recordingId = numericId(log.cachedRecordingId);
                    }
                }
            } else {
                if (!authorization.organizationIsInternal) {
                    return json({ error: 'Internal Basecamp time requires a trusted internal organization manager' }, 403);
                }
                projectId = numericId(log.selectedBasecampProjectId);
                if (!projectId) return rejectSetup('No authorized Basecamp project selected');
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

            const canonicalEntryId = numericId(log.basecampEntryId);
            if (action === 'remove') {
                const entryId = numericId(body.entryId);
                if (!entryId || !canonicalEntryId || entryId !== canonicalEntryId) {
                    return rejectSetup('Entry does not belong to this time log');
                }
            }

            if (canonicalEntryId) {
                const verifiedEntry = await dependencies.verifyEntry(
                    projectAccess.projectId,
                    canonicalEntryId,
                );
                if (!verifiedEntry || verifiedEntry.entryId !== canonicalEntryId) {
                    return rejectSetup('Basecamp entry could not be verified in the authorized project');
                }
                const protectedRecordingId = numericId(log.basecampRecordingId);
                if (!protectedRecordingId) {
                    return rejectSetup('Legacy Basecamp entry requires operator provenance audit');
                }
                if (protectedRecordingId !== verifiedEntry.recordingId) {
                    return rejectSetup('Basecamp entry recording does not match the protected link');
                }
                recordingId = protectedRecordingId;
            } else if (action === 'remove') {
                return rejectSetup('Entry does not belong to this time log');
            } else {
                recordingId = await dependencies.resolveRecording(
                    projectAccess.projectId,
                    recordingId,
                    recordingCandidateKind,
                );
                if (!recordingId) {
                    return rejectSetup(timesheetRecordingFailureMessage({
                        taskBasecampTodoId: timesheetTaskLink(log).todoId,
                    }));
                }
            }

            const link = timesheetTaskLink(log);
            const linkedLog = link.subtask && link.todoId
                ? { ...log, taskBasecampTodoId: link.todoId, taskBasecampProjectId: link.projectId }
                : log;
            const response = await dependencies.performAuthorized(body, {
                authorization,
                log: linkedLog,
                projectId: projectAccess.projectId,
                recordingId,
                entryId: canonicalEntryId,
            });
            if (action === 'sync' && dependencies.recordSyncError) {
                const payload = await response.clone().json().catch(() => null) as {
                    conflict?: boolean;
                    skipped?: boolean;
                    reason?: string;
                    success?: boolean;
                    error?: string;
                } | null;
                const reason = payload?.skipped === true
                    ? payload.reason
                    : (payload?.success === false ? payload.error : undefined);
                // The performer has already written the conflict to the row.
                if (reason && reason !== 'not synced yet' && payload?.conflict !== true) {
                    await dependencies.recordSyncError({
                        timeLogId: log.id,
                        organizationId: log.organizationId,
                        message: reason,
                    });
                }
            }
            return response;
        } catch {
            return json({ error: 'Unable to authorize Basecamp timesheet operation' }, 500);
        }
    };
}
