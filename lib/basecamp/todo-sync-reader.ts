import { classifyBasecampRecording, completableRecordingKind } from '../seo-plan/basecamp-nest';
import { readBasecampRecording, readBasecampTodo, readBasecampTodoSteps } from './api';
import { stepsForTodo, type BasecampTodoStep } from './todo-steps';
import type { BasecampTodoFields, BasecampTodoStepFields, LinkedTodoTask } from './todo-sync';

type ReadFailure = { ok: false; status: number };
type RecordingState = { id: string | number; completed: boolean; assignees?: Array<{ id: number | string }> };
export type TodoRecording = RecordingState & Partial<BasecampTodoFields>;

export type ReadTodo = (
    projectId: string, todoId: string,
) => Promise<{ ok: true; todo: TodoRecording } | ReadFailure>;
export type ReadSteps = (
    projectId: string, parentTodoId: string,
) => Promise<{ ok: true; steps: BasecampTodoStep[] } | ReadFailure>;

export interface RecordingReadProvider {
    readTodo: ReadTodo;
    readSteps: ReadSteps;
    readKind?(projectId: string, recordingId: string): Promise<{ ok: true; kind: 'step' | 'todo' | null } | ReadFailure>;
}

export function basecampSyncReadProvider(): RecordingReadProvider {
    return {
        readTodo: (projectId, todoId) => readBasecampTodo(projectId, todoId, AbortSignal.timeout(5_000)),
        readSteps: (projectId, parentId) => readBasecampTodoSteps(projectId, parentId, { signal: AbortSignal.timeout(5_000) }),
        async readKind(projectId, recordingId) {
            const result = await readBasecampRecording(projectId, recordingId, AbortSignal.timeout(5_000));
            if (!result.ok) return result;
            return { ok: true, kind: completableRecordingKind(classifyBasecampRecording(result.body)) };
        },
    };
}

export async function readLinkedBasecampRecording(
    task: LinkedTodoTask,
    provider: RecordingReadProvider,
    expectedKind?: 'step' | 'todo',
) {
    if (task.parentTaskId && expectedKind !== 'todo') {
        const parentId = task.basecampParentTodoId;
        if (parentId) {
            const result = await provider.readSteps(task.basecampProjectId, parentId);
            if (!result.ok && result.status !== 404) return result;
            const step = result.ok && stepsForTodo(result.steps, parentId).find(item => String(item.id) === task.basecampTodoId);
            if (step) {
                const recording: RecordingState & BasecampTodoStepFields = {
                    kind: 'step', id: step.id, title: step.title, due_on: step.due_on,
                    completed: step.completed, assignees: step.assignees,
                };
                return { ok: true, recording } as const;
            }
        }
        // A child of an unqualified parent can legitimately be a flat to-do.
        // Verify that through recording metadata before using the to-do endpoint.
        if (expectedKind === 'step' || !provider.readKind) return { ok: false, status: 404 } as const;
        const recording = await provider.readKind(task.basecampProjectId, task.basecampTodoId);
        if (!recording.ok) return recording;
        if (recording.kind !== 'todo') return { ok: false, status: 404 } as const;
    }
    const result = await provider.readTodo(task.basecampProjectId, task.basecampTodoId);
    if (!result.ok) return result;
    if (String(result.todo?.id) !== task.basecampTodoId || typeof result.todo.completed !== 'boolean') {
        return { ok: false, status: 502 } as const;
    }
    const { id, completed, due_on, description, assignees } = result.todo;
    return { ok: true, recording: { id, completed, due_on, description, assignees } } as const;
}
