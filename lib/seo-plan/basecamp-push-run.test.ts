import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlanBasecampProvider } from '../basecamp/plan-push-provider';

import {
    syncParentStepOrder,
    syncPlanTask,
    type PlanProviderResult,
    type PlanPushClient,
    type PlanPushDependencies,
    type PlanPushSnapshot,
    type PlanPushTask,
} from './basecamp-push-run.ts';

const at = '2026-10-20T18:14:00.000Z';

function task(overrides: Partial<PlanPushTask> = {}): PlanPushTask {
    return {
        id: 'task-1',
        organizationId: 'org-1',
        clientId: 'client-1',
        title: 'Blog: home addition cost',
        description: 'Draft the outline',
        dueDate: null,
        status: 'todo',

        parentTaskId: null,
        basecampTodoId: null,
        assigneePersonIds: [],
        completionSubscriberPersonIds: [],
        children: [],
        ...overrides,
    };
}

function client(overrides: Partial<PlanPushClient> = {}): PlanPushClient {
    return {
        id: 'client-1',
        syncEnabled: true,
        projectId: '48599958',
        todolistId: '9001',
        projectName: "Maya's Construction",
        todolistName: 'SEO: October',
        syncState: null,
        syncError: null,
        ...overrides,
    };
}

function harness(snapshot: PlanPushSnapshot | null, providerOverrides: Partial<PlanPushDependencies['provider']> = {}) {
    const calls: string[] = [];
    const recorded: Array<{ id: string; state: string; error: string | null }> = [];
    const clients: Array<{ id: string; state: string }> = [];
    const links: string[] = [];
    const ok = async (): Promise<PlanProviderResult> => ({ ok: true });
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (!snapshot) return null;
                if (id === snapshot.task.id) return snapshot;
                return null;
            },
            async linkTodo(taskId, _projectId, todoId) {
                links.push(`${taskId}:${todoId}`);
                if (snapshot && snapshot.task.id === taskId) snapshot.task.basecampTodoId = todoId;
                const child = snapshot?.task.children.find(item => item.id === taskId);
                if (child) child.basecampTodoId = todoId;
            },
            async recordTask(id, sync) {
                recorded.push({ id, state: sync.state, error: sync.error });
            },
            async recordClient(id, sync) {
                clients.push({ id, state: sync.state });
            },
        },
        provider: {
            async createTodo() {
                calls.push('create');
                return { ok: true, todoId: '77', supportsSubtasks: true };
            },
            async getTodo() {
                calls.push('get');
                return { ok: true, completed: false };
            },
            async completeTodo() {
                calls.push('complete');
                return ok();
            },
            async reopenTodo() {
                calls.push('reopen');
                return ok();
            },
            async createStep(input) {
                calls.push(`step:${input.title}`);
                return { ok: true, todoId: '88' };
            },
            ...providerOverrides,
        },
    };
    return { dependencies, calls, recorded, clients, links };
}

test('an undated backlog task never calls Basecamp', async () => {
    const { dependencies, calls, recorded } = harness({ task: task(), client: client(), parent: null });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'skipped');
    assert.deepEqual(calls, []);
    assert.deepEqual(recorded, []);
});

test('adding a due date creates one to-do', async () => {
    const { dependencies, calls, links, recorded } = harness({
        task: task({ dueDate: '2026-10-31' }),
        client: client(),
        parent: null,
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'ok');
    assert.deepEqual(calls, ['create']);
    assert.deepEqual(links, ['task-1:77']);
    assert.equal(recorded[0]?.state, 'ok');
    assert.equal(recorded[0]?.error, null);
});

test('assigning a project creates a to-do even without a due date', async () => {
    const { dependencies, calls } = harness({
        task: task({ initiativeId: 'initiative' }),
        client: client(),
        parent: null,
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'ok');
    assert.deepEqual(calls, ['create']);
});

test('an imported task assigned to a project verifies its existing to-do without creating another', async () => {
    const { dependencies, calls, links } = harness({
        task: task({
            title: 'SEO Set Up',
            initiativeId: 'initiative',
            dueDate: null,
            basecampTodoId: '10425524627',
            children: [{
                id: 'step-1',
                title: 'Connect Google Analytics',
                basecampTodoId: '10425524630',
            }],
        }),
        client: client({ todolistId: '10424778903' }),
        parent: null,
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'ok');
    assert.equal(calls.includes('create'), false);
    assert.equal(calls.some(call => call.startsWith('step:')), false);
    assert.equal(calls[0], 'get');
    assert.deepEqual(links, []);
});

test('a later change syncs completion and steps without updating the existing to-do fields', async () => {
    const { dependencies, calls } = harness({
        task: task({
            dueDate: '2026-11-02',
            basecampTodoId: '77',
            status: 'done',
            assigneePersonIds: [4],
            children: [{ id: 'child-1', title: 'Sources', basecampTodoId: null, dueDate: '2026-11-03' }],
        }),
        client: client(),
        parent: null,
    }, {
        async createStep(input) {
            assert.equal(input.dueDate, '2026-11-03');
            calls.push(`step:${input.title}`);
            return { ok: true, todoId: '88' };
        },
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'ok');
    assert.equal(calls.includes('create'), false);
    assert.deepEqual(calls, ['get', 'complete', 'step:Sources']);
    assert.equal(calls.includes('complete'), true);
    assert.equal(calls.includes('step:Sources'), true);
});

test('successful verification of a linked to-do clears a stale error without a full update', async () => {
    const { dependencies, calls, recorded } = harness({
        task: task({ dueDate: '2026-11-30', basecampTodoId: '10429396134' }),
        client: client(),
        parent: null,
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'ok');
    assert.deepEqual(calls, ['get']);
    assert.deepEqual(recorded, [{ id: 'task-1', state: 'ok', error: null }]);
});

test('one failed attempt is stored and not repeated', async () => {
    let creates = 0;
    const { dependencies, recorded, clients } = harness({
        task: task({ dueDate: '2026-10-31' }),
        client: client(),
        parent: null,
    }, {
        async createTodo() {
            creates += 1;
            return {
                ok: false,
                status: 404,
                scope: 'task',
                message: 'Basecamp returned 404: the to-do list "SEO: October" no longer exists in project "Maya\'s Construction".',
            };
        },
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(creates, 1);
    assert.equal(outcome.status, 'failed');
    if (outcome.status !== 'failed') return;
    assert.equal(outcome.sync.state, 'failed');
    assert.match(outcome.sync.error ?? '', /SEO: October/);
    assert.equal(outcome.sync.attemptedAt, at);
    assert.equal(outcome.scope, 'task');
    assert.equal(outcome.banner.failure, null);
    assert.equal(recorded.length, 1);
    assert.deepEqual(clients, []);
});

test('a revoked connection is one client-wide failure', async () => {
    const { dependencies, clients } = harness({
        task: task({ dueDate: '2026-10-31', basecampTodoId: '77' }),
        client: client(),
        parent: null,
    }, {
        async getTodo() {
            return {
                ok: false,
                status: 401,
                scope: 'client',
                message: 'Basecamp returned 401: the connection is no longer authorized.',
            };
        },
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'failed');
    if (outcome.status !== 'failed') return;
    assert.equal(outcome.scope, 'client');
    assert.match(outcome.banner.failure ?? '', /401/);
    assert.deepEqual(clients, [{ id: 'client-1', state: 'failed' }]);
});

test('a client with no Basecamp project does nothing visible', async () => {
    const { dependencies, calls, recorded } = harness({
        task: task({ dueDate: '2026-10-31', initiativeId: 'initiative' }),
        client: client({ syncEnabled: false, projectId: null }),
        parent: null,
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.deepEqual(outcome, { status: 'skipped', reason: 'no-project' });
    assert.deepEqual(calls, []);
    assert.deepEqual(recorded, []);
});

test('a qualifying child pushes the parent to-do instead of a second to-do', async () => {
    const parent = task({ id: 'parent-1', initiativeId: 'initiative', title: 'Citations' });
    const child = task({ id: 'child-1', parentTaskId: 'parent-1', dueDate: '2026-10-31', title: 'Houzz' });
    const calls: string[] = [];
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (id === 'child-1') return { task: child, client: client(), parent: { id: parent.id, initiativeId: parent.initiativeId, dueDate: parent.dueDate } };
                if (id === 'parent-1') return { task: parent, client: client(), parent: null };
                return null;
            },
            async linkTodo(taskId, _projectId, todoId) {
                if (taskId === parent.id) parent.basecampTodoId = todoId;
            },
            async recordTask() {},
            async recordClient() {},
        },
        provider: {
            async createTodo(input) {
                calls.push(`create:${input.title}`);
                return { ok: true, todoId: '77', supportsSubtasks: true };
            },
            async getTodo() { return { ok: true, completed: false }; },
            async completeTodo() { return { ok: true }; },
            async reopenTodo() { return { ok: true }; },
            async createStep() { return { ok: true, todoId: '88' }; },
        },
    };
    const outcome = await syncPlanTask('child-1', dependencies);
    assert.equal(outcome.status, 'ok');
    assert.deepEqual(calls, ['create:Citations']);
});

test('new subtasks are steps on the parent to-do and never their own to-dos', async () => {
    const parent = task({
        id: 'parent-1',
        title: 'Citations cleanup',
        initiativeId: 'initiative',
        basecampTodoId: '77',
        children: [
            { id: 'houzz', title: 'Houzz photos', basecampTodoId: null },
            { id: 'porch', title: 'Porch listing', basecampTodoId: null },
            { id: 'kept', title: 'Already a to-do', basecampTodoId: '55' },
        ],
    });
    const created: string[] = [];
    const steps: Array<{ parentTodoId: string; title: string }> = [];
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (id !== parent.id) return null;
                return { task: parent, client: client(), parent: null };
            },
            async linkTodo(taskId, _projectId, todoId) {
                const child = parent.children.find(item => item.id === taskId);
                if (child) child.basecampTodoId = todoId;
            },
            async recordTask() {},
            async recordClient() {},
        },
        provider: {
            async createTodo(input) {
                created.push(input.title);
                return { ok: true, todoId: '999', supportsSubtasks: true };
            },
            async getTodo() { return { ok: true, completed: false, supportsSubtasks: true }; },
            async completeTodo() { return { ok: true }; },
            async reopenTodo() { return { ok: true }; },
            async createStep(input) {
                steps.push({ parentTodoId: input.parentTodoId, title: input.title });
                return { ok: true, todoId: String(80 + steps.length) };
            },
        },
    };
    const outcome = await syncPlanTask(parent.id, dependencies);
    assert.equal(outcome.status, 'ok');
    assert.deepEqual(created, []);
    assert.deepEqual(steps, [
        { parentTodoId: '77', title: 'Houzz photos' },
        { parentTodoId: '77', title: 'Porch listing' },
    ]);
});

test('a child of an unqualified parent becomes its own to-do when that child is pushed', async () => {
    const parent = task({ id: 'parent-1', title: 'Later', dueDate: null });
    const child = task({
        id: 'child-1',
        title: 'Houzz photos',
        parentTaskId: parent.id,
        initiativeId: 'initiative',
        dueDate: null,
    });
    const created: string[] = [];
    const steps: string[] = [];
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (id === child.id) {
                    return {
                        task: child,
                        client: client(),
                        parent: { id: parent.id, initiativeId: parent.initiativeId, dueDate: parent.dueDate },
                    };
                }
                return null;
            },
            async linkTodo() {},
            async recordTask() {},
            async recordClient() {},
        },
        provider: {
            async createTodo(input) {
                created.push(input.title);
                return { ok: true, todoId: '41', supportsSubtasks: true };
            },
            async getTodo() { return { ok: true, completed: false }; },
            async completeTodo() { return { ok: true }; },
            async reopenTodo() { return { ok: true }; },
            async createStep(input) {
                steps.push(input.title);
                return { ok: true, todoId: '88' };
            },
        },
    };
    const outcome = await syncPlanTask(child.id, dependencies);
    assert.equal(outcome.status, 'ok');
    assert.deepEqual(created, ['Houzz photos']);
    assert.deepEqual(steps, []);
});

test('a child push records the result on the child, and a later success clears it', async () => {
    const parent = task({
        id: 'parent-1',
        title: 'Indexing + bloat triage',
        dueDate: '2026-11-30',
        basecampTodoId: '10429396134',
        description: 'Pick one page per service and city.',
        children: [{ id: 'child-1', title: 'Hide the duplicates', basecampTodoId: null }],
    });
    const child = task({
        id: 'child-1',
        parentTaskId: 'parent-1',
        dueDate: '2026-11-30',
        title: 'Hide the duplicates',
    });
    const recorded: Array<{ id: string; state: string; error: string | null }> = [];
    const calls: string[] = [];
    let fail = true;
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (id === 'child-1') {
                    return {
                        task: child,
                        client: client(),
                        parent: { id: parent.id, initiativeId: parent.initiativeId, dueDate: parent.dueDate },
                    };
                }
                if (id === 'parent-1') return { task: parent, client: client(), parent: null };
                return null;
            },
            async linkTodo(taskId, _projectId, todoId) {
                const step = parent.children.find(item => item.id === taskId);
                if (step) step.basecampTodoId = todoId;
            },
            async recordTask(id, sync) {
                recorded.push({ id, state: sync.state, error: sync.error });
            },
            async recordClient() {},
        },
        provider: {
            async createTodo() {
                throw new Error('an existing parent to-do must be reused');
            },
            async getTodo() {
                calls.push('get');
                if (fail) {
                    return { ok: false, status: 404, scope: 'task', message: 'Basecamp returned 404' };
                }
                return { ok: true, completed: false, supportsSubtasks: true };
            },
            async completeTodo() { return { ok: true }; },
            async reopenTodo() { return { ok: true }; },
            async createStep(input) {
                calls.push(`step:${input.title}`);
                return { ok: true, todoId: '88' };
            },
        },
    };

    const failed = await syncPlanTask('child-1', dependencies);
    assert.equal(failed.status, 'failed');
    assert.deepEqual(calls, ['get']);
    assert.deepEqual(recorded.map(row => row.id), ['parent-1', 'child-1']);
    assert.ok(recorded.every(row => row.state === 'failed' && /404/.test(row.error ?? '')));

    fail = false;
    recorded.length = 0;
    calls.length = 0;
    const succeeded = await syncPlanTask('child-1', dependencies);
    assert.equal(succeeded.status, 'ok');
    if (succeeded.status !== 'ok') return;
    assert.equal(succeeded.sync.error, null);
    assert.deepEqual(calls, ['get', 'step:Hide the duplicates']);
    assert.deepEqual(recorded, [
        { id: 'parent-1', state: 'ok', error: null },
        { id: 'child-1', state: 'ok', error: null },
    ]);
});

test('a parent push turns a flat child to-do into a subtask and trashes it only after the step is saved', async () => {
    const calls: string[] = [];
    const child = { id: 'child-1', title: 'Houzz', basecampTodoId: '100', pendingTrashId: null as string | null };
    const parent = task({
        id: 'parent-1',
        initiativeId: 'initiative',
        title: 'Citations',
        basecampTodoId: '77',
        children: [child],
    });
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (id === 'child-1') {
                    return {
                        task: task({ id: 'child-1', title: 'Houzz', parentTaskId: 'parent-1', basecampTodoId: child.basecampTodoId }),
                        client: client(),
                        parent: { id: 'parent-1', initiativeId: 'initiative', dueDate: null },
                    };
                }
                if (id === 'parent-1') return { task: parent, client: client(), parent: null };
                return null;
            },
            async linkTodo(taskId, _projectId, todoId, _at, pendingTrashId) {
                calls.push(`link:${taskId}:${todoId}:${pendingTrashId ?? ''}`);
                child.basecampTodoId = todoId;
                child.pendingTrashId = pendingTrashId ?? null;
            },
            async clearPendingTrash(taskId) {
                calls.push(`clear:${taskId}`);
                child.pendingTrashId = null;
            },
            async recordTask() {},
            async recordClient() {},
        },
        provider: {
            async createTodo() { return { ok: true, todoId: '77' }; },
            async getTodo() { calls.push('get'); return { ok: true, completed: false }; },
            async completeTodo() { return { ok: true }; },
            async reopenTodo() { return { ok: true }; },
            async createStep(input) {
                calls.push(`step:${input.title}`);
                return { ok: true, todoId: '200' };
            },
            async inspectRecording(input) {
                calls.push(`inspect:${input.recordingId}`);
                if (input.recordingId === '200') {
                    return { ok: true, recording: { kind: 'step', parentTodoId: '77', trashed: false } };
                }
                return { ok: true, recording: { kind: 'todo', trashed: false } };
            },
            async listSteps() {
                calls.push('list-steps');
                return { ok: true, steps: [] };
            },
            async trashRecording(input) {
                calls.push(`trash:${input.recordingId}`);
                return { ok: true, alreadyGone: false };
            },
        },
    };
    const outcome = await syncPlanTask('child-1', dependencies);
    assert.equal(outcome.status, 'ok');
    const linkAt = calls.indexOf('link:child-1:200:100');
    const trashAt = calls.indexOf('trash:100');
    assert.ok(linkAt > calls.indexOf('step:Houzz'));
    assert.ok(trashAt > linkAt);
    assert.ok(calls.indexOf('clear:child-1') > trashAt);
    assert.equal(calls.includes('get'), true);
    assert.equal(child.basecampTodoId, '200');
});

test('a done parent push completes a done child step and then completes the parent again', async () => {
    const calls: string[] = [];
    const child = {
        id: 'child-1',
        title: 'Houzz',
        status: 'done',
        basecampTodoId: '100',
        pendingTrashId: null as string | null,
    };
    const parent = task({
        id: 'parent-1',
        initiativeId: 'initiative',
        status: 'done',
        title: 'Citations',
        basecampTodoId: '77',
        children: [child],
    });
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (id === 'child-1') {
                    return {
                        task: task({
                            id: 'child-1',
                            title: 'Houzz',
                            status: 'done',
                            parentTaskId: 'parent-1',
                            basecampTodoId: child.basecampTodoId,
                        }),
                        client: client(),
                        parent: { id: 'parent-1', initiativeId: 'initiative', dueDate: null },
                    };
                }
                if (id === 'parent-1') return { task: parent, client: client(), parent: null };
                return null;
            },
            async linkTodo(taskId, _projectId, todoId, _at, pendingTrashId) {
                calls.push(`link:${taskId}:${todoId}:${pendingTrashId ?? ''}`);
                child.basecampTodoId = todoId;
                child.pendingTrashId = pendingTrashId ?? null;
            },
            async clearPendingTrash(taskId) {
                calls.push(`clear:${taskId}`);
                child.pendingTrashId = null;
            },
            async recordTask() {},
            async recordClient() {},
        },
        provider: {
            async createTodo() { return { ok: true, todoId: '77' }; },
            async getTodo() { calls.push('get'); return { ok: true, completed: true }; },
            async completeTodo(input) { calls.push(`complete-todo:${input.todoId}`); return { ok: true }; },
            async reopenTodo(input) { calls.push(`reopen:${input.todoId}`); return { ok: true }; },
            async createStep(input) { calls.push(`step:${input.title}`); return { ok: true, todoId: '200' }; },
            async completeStep(input) { calls.push(`complete-step:${input.stepId}`); return { ok: true }; },
            async inspectRecording(input) {
                calls.push(`inspect:${input.recordingId}`);
                if (input.recordingId === '77') {
                    return { ok: true, recording: { kind: 'todo', trashed: false, completed: true } };
                }
                return { ok: true, recording: { kind: 'todo', trashed: false, completed: true } };
            },
            async listSteps() { calls.push('list-steps'); return { ok: true, steps: [] }; },
            async trashRecording(input) { calls.push(`trash:${input.recordingId}`); return { ok: true, alreadyGone: false }; },
        },
    };
    const outcome = await syncPlanTask('child-1', dependencies);
    assert.equal(outcome.status, 'ok');
    const reopenAt = calls.indexOf('reopen:77');
    const stepAt = calls.indexOf('step:Houzz');
    const completeStepAt = calls.indexOf('complete-step:200');
    const completeParentAt = calls.lastIndexOf('complete-todo:77');
    const trashAt = calls.indexOf('trash:100');
    assert.ok(reopenAt > calls.indexOf('get'));
    assert.ok(stepAt > reopenAt);
    assert.ok(completeStepAt > stepAt);
    assert.ok(completeParentAt > completeStepAt);
    assert.ok(trashAt > completeParentAt);
});

test('a child under a parent that does not qualify is nested instead of updated as its own to-do', async () => {
    const calls: string[] = [];
    const childTask = task({
        id: 'child-1',
        title: 'Houzz',
        dueDate: '2026-10-31',
        parentTaskId: 'parent-1',
        basecampTodoId: '100',
    });
    const parent = task({
        id: 'parent-1',
        title: 'Citations',

        dueDate: null,
        basecampTodoId: '77',
        children: [],
    });
    const dependencies: PlanPushDependencies = {
        now: () => at,
        store: {
            async load(id) {
                if (id === 'child-1') {
                    return { task: childTask, client: client(), parent: { id: parent.id, initiativeId: parent.initiativeId, dueDate: parent.dueDate } };
                }
                if (id === 'parent-1') return { task: parent, client: client(), parent: null };
                return null;
            },
            async linkTodo(taskId, _projectId, todoId) {
                calls.push(`link:${taskId}:${todoId}`);
                childTask.basecampTodoId = todoId;
            },
            async clearPendingTrash() {},
            async recordTask() {},
            async recordClient() {},
        },
        provider: {
            async createTodo() { calls.push('create'); return { ok: true, todoId: '300' }; },
            async getTodo() { return { ok: true, completed: false }; },
            async completeTodo() { return { ok: true }; },
            async reopenTodo() { return { ok: true }; },
            async createStep() { calls.push('step'); return { ok: true, todoId: '200' }; },
            async inspectRecording() {
                return { ok: true, recording: { kind: 'todo', trashed: false } };
            },
            async listSteps() { return { ok: true, steps: [] }; },
            async trashRecording() { calls.push('trash'); return { ok: true, alreadyGone: false }; },
        },
    };
    const outcome = await syncPlanTask('child-1', dependencies);
    assert.equal(outcome.status, 'ok');
    assert.equal(calls.includes('step'), true);
    assert.equal(calls.includes('trash'), true);
    assert.equal(calls.includes('create'), false);
});

test('an undated backlog task is not lifted out of a subtask', async () => {
    const calls: string[] = [];
    const { dependencies } = harness({
        task: task({ dueDate: null, basecampTodoId: '100' }),
        client: client(),
        parent: null,
    }, {
        async inspectRecording() {
            calls.push('inspect');
            return { ok: true, recording: { kind: 'step', parentTodoId: '77', trashed: false } };
        },
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'skipped');
    assert.deepEqual(calls, []);
});

test('a qualifying top-level task that is still a subtask becomes a to-do before its completion is checked', async () => {
    const calls: string[] = [];
    const row = task({ initiativeId: 'initiative', basecampTodoId: '100', title: 'Houzz' });
    const { dependencies } = harness({ task: row, client: client(), parent: null }, {
        async inspectRecording() {
            calls.push('inspect');
            return { ok: true, recording: { kind: 'step', parentTodoId: '77', trashed: false } };
        },
        async listSteps() {
            return { ok: true, steps: [] };
        },
        async listTodos() {
            calls.push('list-todos');
            return { ok: true, todos: [] };
        },
        async createTodo(input) {
            calls.push(`create:${input.title}`);
            return { ok: true, todoId: '300' };
        },
        async getTodo(input) {
            calls.push(`get:${input.todoId}`);
            return { ok: true };
        },
        async trashRecording(input) {
            calls.push(`trash:${input.recordingId}`);
            return { ok: true, alreadyGone: false };
        },
    });
    const outcome = await syncPlanTask('task-1', dependencies);
    assert.equal(outcome.status, 'ok');
    const createAt = calls.indexOf('create:Houzz');
    const trashAt = calls.indexOf('trash:100');
    const verifyAt = calls.indexOf('get:300');
    assert.ok(createAt >= 0);
    assert.ok(trashAt > createAt);
    assert.ok(verifyAt > trashAt);
    assert.equal(row.basecampTodoId, '300');
});

test('new subtasks are created in plan order and repositioned only when Basecamp disagrees', async () => {
    const parent = task({
        id: 'parent-1',
        title: 'Indexing + bloat triage',
        initiativeId: 'initiative',
        basecampTodoId: '10429396134',
        children: [
            { id: 'clean', title: 'Clean the sitemap', basecampTodoId: null, position: 4, createdAt: '2026-10-04T00:00:00.000Z' },
            { id: 'list', title: 'List duplicate and junk pages', basecampTodoId: null, position: 1, createdAt: '2026-10-01T00:00:00.000Z' },
            { id: 'pick', title: 'Pick the main page', basecampTodoId: null, position: 2, createdAt: '2026-10-02T00:00:00.000Z' },
        ],
    });
    const created: string[] = [];
    const positions: string[] = [];
    const remote: string[] = [];
    let next = 11;
    const { dependencies } = harness({ task: parent, client: client(), parent: null }, {
        async createStep(input) {
            const id = String(next);
            next += 11;
            created.push(input.title);
            remote.unshift(id);
            return { ok: true, todoId: id };
        },
        async listSteps() {
            return { ok: true, steps: remote.map(id => ({ id, title: id })) };
        },
        async repositionStep(input) {
            positions.push(`${input.stepId}:${input.position}`);
            const from = remote.indexOf(input.stepId);
            if (from >= 0) remote.splice(from, 1);
            remote.splice(input.position - 1, 0, input.stepId);
            return { ok: true };
        },
    });
    const outcome = await syncPlanTask(parent.id, dependencies);
    assert.equal(outcome.status, 'ok');
    assert.deepEqual(created, [
        'List duplicate and junk pages',
        'Pick the main page',
        'Clean the sitemap',
    ]);
    assert.deepEqual(remote, ['11', '22', '33']);
    assert.ok(positions.length > 0);

    positions.length = 0;
    const again = await syncPlanTask(parent.id, dependencies);
    assert.equal(again.status, 'ok');
    assert.deepEqual(positions, []);
    assert.deepEqual(created, [
        'List duplicate and junk pages',
        'Pick the main page',
        'Clean the sitemap',
    ]);
});

test('reordering children of an unqualified parent still moves the steps', async () => {
    const positions: string[] = [];
    const parent = task({
        id: 'parent-1',
        title: 'Indexing + bloat triage',

        dueDate: null,
        basecampTodoId: '10429396134',
        children: [
            { id: 'clean', title: 'Clean the sitemap', basecampTodoId: '44', position: 2, createdAt: '2026-10-04T00:00:00.000Z' },
            { id: 'list', title: 'List duplicate and junk pages', basecampTodoId: '11', position: 1, createdAt: '2026-10-01T00:00:00.000Z' },
        ],
    });
    const { dependencies, recorded } = harness({ task: parent, client: client(), parent: null }, {
        async listSteps() {
            return { ok: true, steps: [{ id: '44', title: 'Clean the sitemap' }, { id: '11', title: 'List duplicate and junk pages' }] };
        },
        async repositionStep(input) {
            positions.push(`${input.stepId}:${input.position}`);
            return { ok: true };
        },
    });
    const skipped = await syncPlanTask(parent.id, dependencies);
    assert.equal(skipped.status, 'skipped');
    assert.deepEqual(positions, []);

    const ordered = await syncParentStepOrder(parent.id, dependencies);
    assert.equal(ordered.ok, true);
    assert.deepEqual(positions, ['11:1']);
    assert.equal(recorded.at(-1)?.state, 'ok');
});

test('the live plan provider only sends due_on when creating to-dos or steps', async t => {
    const original = process.env;
    t.after(() => { process.env = original; });
    process.env = { ...original, BASECAMP_ACCOUNT_ID: '100', BASECAMP_ACCESS_TOKEN: 'fixture' };
    const requests: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        const method = init.method ?? 'GET';
        requests.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
        if (path.endsWith('/subtasks.json')) return Response.json({ id: 81, title: 'Step' });
        return Response.json({ id: 77, type: 'Todo', completed: false, due_on: '2026-12-11' });
    });
    const provider = createPlanBasecampProvider();
    const dueDate = '2026-12-07';
    const linked = harness({ task: task({ dueDate, basecampTodoId: '77' }), client: client(), parent: null }, provider);
    assert.equal((await syncPlanTask('task-1', linked.dependencies)).status, 'ok');
    assert.ok(requests.some(({ path }) => path.endsWith('/todos/77.json')));
    assert.ok(requests.every(({ method, body }) => method === 'GET' && body === undefined));

    requests.length = 0;
    const unlinked = harness({ task: task({ dueDate }), client: client(), parent: null }, provider);
    assert.equal((await syncPlanTask('task-1', unlinked.dependencies)).status, 'ok');
    assert.deepEqual(requests.map(({ method, body }) => [method, body?.due_on]), [['POST', dueDate]]);
    assert.equal((await provider.createStep({ projectId: '202', parentTodoId: '77', title: 'Step', dueDate })).ok, true);
    assert.deepEqual(requests.at(-1), {
        method: 'POST', path: '/100/recordings/77/subtasks.json', body: { title: 'Step', due_on: dueDate },
    });
});
