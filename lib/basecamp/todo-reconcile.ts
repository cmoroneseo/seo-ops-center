import { taskDescriptionText } from '../tasks/description';
import {
    applyBasecampTodoToTask,
    basecampCompletionStatus,
    hasBasecampTodoFields,
    type TodoSyncOptions,
    type LinkedTodoTask,
    type SaveTodoSync,
    type TodoFieldChange,
    type TodoSyncPatch,
} from './todo-sync';
import { readLinkedBasecampRecording, type RecordingReadProvider } from './todo-sync-reader';

const MAX_TASKS = 200;
const PAGE_SIZE = 50;
const RUN_BUDGET_MS = 240_000;
const DAY_MS = 86_400_000;
const MAX_SCOPED_TASKS = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReconcileTask = LinkedTodoTask & { clientName?: string };
type ListTasks = (offset: number, limit: number) => Promise<ReconcileTask[]>;

interface ReconcileRuntime extends RecordingReadProvider {
    save: SaveTodoSync;
    pause(): Promise<void>;
    now(): string;
}

export interface TodoReconcileDependencies extends ReconcileRuntime {
    count(): Promise<number>;
    list: ListTasks;
}

interface ScopedTodoReconcileDependencies extends ReconcileRuntime {
    listByIds(organizationId: string, ids: string[]): Promise<Array<ReconcileTask & { clientName: string }>>;
}

interface TodoPlanRow {
    taskId: string;
    clientName: string | null;
    field: TodoFieldChange | 'completion';
    before: string | null;
    after: string | null;
}

export function parseScopedTodoTaskIds(value: unknown): { ids: string[] } | { error: string } {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SCOPED_TASKS) {
        return { error: `taskIds must contain 1 to ${MAX_SCOPED_TASKS} task UUIDs.` };
    }
    const ids = new Set<string>();
    for (const id of value) {
        if (typeof id !== 'string' || !UUID.test(id)) return { error: 'taskIds must contain valid UUIDs.' };
        ids.add(id.toLowerCase());
    }
    return { ids: [...ids] };
}

type ScopedReconcileResult =
    | { counts: Awaited<ReturnType<typeof runTodoReconcile>> & { planned: number }; plan: TodoPlanRow[] }
    | { error: string; taskIds: string[] };

export async function reconcileScopedBasecampTodos(
    { organizationId, taskIds, dryRun = true }: { organizationId: string; taskIds: unknown; dryRun?: boolean },
    dependencies: ScopedTodoReconcileDependencies,
    options: TodoSyncOptions = {},
): Promise<ScopedReconcileResult> {
    const input = parseScopedTodoTaskIds(taskIds);
    if ('error' in input) return { error: input.error, taskIds: [] };

    const start = Date.parse(dependencies.now());
    const requested = new Set(input.ids);
    const tasks = new Map<string, ReconcileTask>();
    const rejected = new Set<string>();
    for (const task of await dependencies.listByIds(organizationId, input.ids)) {
        if (!requested.has(task.id) || task.organizationId !== organizationId || !task.basecampTodoId || !task.basecampProjectId) {
            rejected.add(task.id);
        } else {
            tasks.set(task.id, task);
        }
    }
    const ordered = input.ids.flatMap(id => {
        const task = tasks.get(id);
        if (!task) rejected.add(id);
        return task ? [task] : [];
    });
    if (rejected.size) {
        return { error: 'Every task must be requested and linked to Basecamp in this organization.', taskIds: [...rejected] };
    }

    const plan: TodoPlanRow[] = [];
    const counts = await runTodoReconcile(dependencies, {
        start, total: ordered.length, limit: ordered.length, offset: 0,
        list: async (offset, limit) => ordered.slice(offset, offset + limit),
    }, options, { dryRun: dryRun !== false, plan });
    return { counts: { ...counts, planned: new Set(plan.map(row => row.taskId)).size }, plan };
}

export async function reconcileBasecampTodos(
    enabled: string | undefined,
    dependencies: TodoReconcileDependencies,
    options: TodoSyncOptions = {},
) {
    if (enabled !== 'true') return { skipped: 'disabled' } as const;

    const start = Date.parse(dependencies.now());
    const total = await dependencies.count();
    const limit = Math.min(total, MAX_TASKS);
    // Stable ordering and a moving daily start keep the cap from permanently
    // excluding the same clients. Wrap once when the window crosses the end.
    const offset = total > limit ? (Math.floor(start / DAY_MS) * MAX_TASKS) % total : 0;
    return runTodoReconcile(dependencies, {
        start, total, limit, offset, list: (offset, size) => dependencies.list(offset, size),
    }, options);
}

function describePlanValue(field: TodoFieldChange, value?: string | null) {
    if (field !== 'description') return value ?? null;
    const text = taskDescriptionText(value);
    return text.length > 120 ? `${text.slice(0, 119)}…` : text || null;
}

function todoPlanRows(
    task: ReconcileTask,
    patch: TodoSyncPatch,
    changes: readonly TodoFieldChange[],
    completion?: string,
): TodoPlanRow[] {
    const identity = { taskId: task.id, clientName: task.clientName ?? null };
    const rows: TodoPlanRow[] = changes.map(field => ({
        ...identity, field, before: describePlanValue(field, task[field]), after: describePlanValue(field, patch[field]),
    }));
    if (completion) rows.push({ ...identity, field: 'completion', before: task.status, after: completion });
    return rows;
}

async function runTodoReconcile(
    dependencies: ReconcileRuntime,
    { start, total, limit, offset, list }: { start: number; total: number; limit: number; offset: number; list: ListTasks },
    options: TodoSyncOptions,
    scope?: { dryRun: boolean; plan: TodoPlanRow[] },
) {
    const result = { checked: 0, updated: 0, missing: 0, failed: 0, conflicted: 0, remaining: total, rateLimited: false };
    const withinBudget = () => Date.parse(dependencies.now()) - start < RUN_BUDGET_MS;

    for (let scanned = 0; scanned < limit && withinBudget();) {
        const size = Math.min(PAGE_SIZE, limit - scanned, total - offset);
        const tasks = await list(offset, size);
        for (const task of tasks) {
            if (!withinBudget()) return result;
            if (result.checked) await dependencies.pause();
            result.checked += 1;
            result.remaining -= 1;
            try {
                const read = await readLinkedBasecampRecording(task, dependencies);
                if (!read.ok && read.status === 429) {
                    result.rateLimited = true;
                    result.remaining += 1;
                    return result;
                }
                if (!read.ok && read.status === 404) {
                    // A missing recording or unverified parent is skipped.
                    result.missing += 1;
                    continue;
                }
                if (!read.ok) {
                    result.failed += 1;
                    continue;
                }
                const recording = read.recording;
                if (!('kind' in recording) && !hasBasecampTodoFields(recording)) {
                    result.failed += 1;
                    continue;
                }
                const status = basecampCompletionStatus(task, recording.completed, 'reconcile');
                const completion = status && status !== 'plan-reopen' ? { status, logReopen: true } : undefined;
                const { patch, changes } = applyBasecampTodoToTask(task, recording, options, { completion: completion?.status });
                if (!changes.length && !completion) continue;
                scope?.plan.push(...todoPlanRows(task, patch, changes, completion?.status));
                if (scope?.dryRun) continue;
                if (await dependencies.save(task, patch, changes, dependencies.now(), 'Basecamp', completion)) result.updated += 1;
                else result.conflicted += 1;
            } catch {
                result.failed += 1;
            }
        }
        result.remaining -= size - tasks.length;
        scanned += size;
        offset = (offset + size) % total;
    }
    return result;
}
