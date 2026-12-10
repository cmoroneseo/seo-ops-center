import {
    applyBasecampTodoToTask,
    basecampCompletionStatus,
    hasBasecampTodoFields,
    type TodoSyncOptions,
    type LinkedTodoTask,
    type SaveTodoSync,
} from './todo-sync';

import { readLinkedBasecampRecording, type RecordingReadProvider } from './todo-sync-reader';

const MAX_TASKS = 200;
const PAGE_SIZE = 50;
const RUN_BUDGET_MS = 240_000;
const DAY_MS = 86_400_000;

export interface TodoReconcileDependencies extends RecordingReadProvider {
    count(): Promise<number>;
    list(offset: number, limit: number): Promise<LinkedTodoTask[]>;
    save: SaveTodoSync;
    pause(): Promise<void>;
    now(): string;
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
    let offset = total > limit ? (Math.floor(start / DAY_MS) * MAX_TASKS) % total : 0;
    const result = { checked: 0, updated: 0, missing: 0, failed: 0, conflicted: 0, remaining: total, rateLimited: false };
    const withinBudget = () => Date.parse(dependencies.now()) - start < RUN_BUDGET_MS;

    for (let scanned = 0; scanned < limit && withinBudget();) {
        const size = Math.min(PAGE_SIZE, limit - scanned, total - offset);
        const tasks = await dependencies.list(offset, size);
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
                const { patch, changes } = applyBasecampTodoToTask(task, recording, options);
                const status = basecampCompletionStatus(task, recording.completed, 'reconcile');
                const completion = status && status !== 'plan-reopen' ? { status, logReopen: true } : undefined;
                if (!changes.length && !completion) continue;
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
