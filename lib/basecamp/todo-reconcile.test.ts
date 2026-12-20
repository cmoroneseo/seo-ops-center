import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { normalizeBasecampTodoStep } from './todo-steps';
import { reconcileBasecampTodos, reconcileScopedBasecampTodos, type TodoReconcileDependencies } from './todo-reconcile';
import { createTodoSyncSource } from './todo-sync-store';

const task = {
    id: 'task-a', organizationId: 'org-a', clientId: 'client-a', clientName: 'Client', title: 'Review',
    basecampTodoId: '77', basecampProjectId: '202', lastSyncedAt: null,
    parentTaskId: null, basecampParentTodoId: null, status: 'todo', statusHistory: [],
    due_date: '2026-12-07T00:00:00.000Z', description: 'Review', custom_fields: null, assigneeIds: [],
};
const now = () => '2026-12-10T10:00:00.000Z';
const scopedTask = { ...task, id: '00000000-0000-4000-8000-0000000000aa', clientName: 'Client A' };
const otherId = '00000000-0000-4000-8000-0000000000bb';
const scope = { organizationId: task.organizationId, taskIds: [scopedTask.id] };
const unexpectedCall = () => assert.fail('unexpected call in scoped reconcile');

test('scoped reconcile skips preview rows and writes for cosmetic description differences', async () => {
    const row = { ...scopedTask, description: 'Review  the draft. \r\n\r\n\r\nPublish.',
        custom_fields: { basecamp_description_html: '<p>Older mirror</p>' } };
    const dependencies = {
        listByIds: async () => [row],
        readTodo: async () => ({ ok: true as const, todo: {
            id: 77, due_on: '2026-12-07', description: '<p>Review the draft.</p><p>Publish.</p>', completed: false,
        } }),
        readSteps: unexpectedCall, save: unexpectedCall, pause: unexpectedCall, now,
    };
    for (const dryRun of [true, false]) {
        const result = await reconcileScopedBasecampTodos({ ...scope, dryRun }, dependencies);
        assert.ok('plan' in result);
        assert.deepEqual(result.plan, []);
        assert.equal(result.counts.checked, 1);
        assert.equal(result.counts.updated, 0);
        assert.equal(result.counts.failed, 0);
    }
});

test('scoped preview produces the same plan as apply with clean, bounded description text', async () => {
    const before = '<p>Original <bc-attachment sgid="before-secret"></bc-attachment></p>';
    const after = `<p><bc-attachment sgid="after-secret"></bc-attachment> ${'Revised '.repeat(20)}</p>`;
    const row = { ...scopedTask, description: before };
    const dependencies = {
        listByIds: async (organizationId: string, ids: string[]) => {
            assert.equal(organizationId, task.organizationId);
            assert.deepEqual(ids, [scopedTask.id]);
            return [row];
        },
        readTodo: async (projectId: string, id: string) => {
            assert.deepEqual([projectId, id], [task.basecampProjectId, task.basecampTodoId]);
            return {
                ok: true as const,
                todo: { id, due_on: '2026-12-11', description: after, completed: true },
            };
        },
        readSteps: unexpectedCall,
        save: unexpectedCall,
        pause: unexpectedCall,
        now,
    };
    const request = { ...scope, taskIds: [scopedTask.id.toUpperCase(), scopedTask.id] };
    const preview = await reconcileScopedBasecampTodos(request, dependencies);
    assert.ok('plan' in preview);
    assert.deepEqual(preview.counts, {
        checked: 1, updated: 0, planned: 1, missing: 0, failed: 0, conflicted: 0, remaining: 0, rateLimited: false,
    });
    const writes: Array<Parameters<TodoReconcileDependencies['save']>> = [];
    const applied = await reconcileScopedBasecampTodos({ ...request, dryRun: false }, {
        ...dependencies,
        save: async (...args) => { writes.push(args); return true; },
    });
    assert.ok('plan' in applied);
    assert.deepEqual(applied.plan, preview.plan);
    const display = { taskId: row.id, clientName: row.clientName };
    const text = `[attachment] ${'Revised '.repeat(20).trimEnd()}`;
    assert.deepEqual(preview.plan, [
        { ...display, field: 'due_date', before: row.due_date, after: '2026-12-11T00:00:00.000Z' },
        { ...display, field: 'description', before: 'Original [attachment]', after: `${text.slice(0, 119)}…` },
        { ...display, field: 'completion', before: 'todo', after: 'done' },
    ]);
    assert.equal(applied.counts.updated, 1);
    assert.deepEqual(writes, [[row, {
        due_date: '2026-12-11T00:00:00.000Z', description: text,
        custom_fields: { basecamp_description_html: after },
    }, ['due_date', 'description'], now(), 'Basecamp', { status: 'done', logReopen: true }]]);
});

test('the scoped preview shows old and new titles for linked steps', async () => {
    const child = { ...scopedTask, parentTaskId: 'parent-task', basecampParentTodoId: '100' };
    const result = await reconcileScopedBasecampTodos(scope, {
        listByIds: async () => [child],
        readTodo: unexpectedCall,
        readSteps: async () => ({
            ok: true,
            steps: [normalizeBasecampTodoStep({ id: 77, title: 'Renamed step', parent: { id: 100 } })!],
        }),
        save: unexpectedCall,
        pause: unexpectedCall,
        now,
    });
    assert.ok('plan' in result);
    assert.deepEqual(result.plan, [{
        taskId: child.id, clientName: child.clientName, field: 'title', before: child.title, after: 'Renamed step',
    }]);
});

test('scoped reconcile rejects missing, foreign, unlinked, or unexpected rows before contacting Basecamp', async () => {
    for (const [rows, rejected] of [
        [[], [scopedTask.id]],
        [[{ ...scopedTask, organizationId: 'org-b' }], [scopedTask.id]],
        [[{ ...scopedTask, basecampTodoId: '' }], [scopedTask.id]],
        [[scopedTask, { ...scopedTask, id: otherId }], [otherId]],
    ] as const) {
        const result = await reconcileScopedBasecampTodos({ ...scope, dryRun: false }, {
            listByIds: async () => [...rows],
            readTodo: unexpectedCall, readSteps: unexpectedCall, save: unexpectedCall, pause: unexpectedCall, now,
        });
        assert.ok('error' in result);
        assert.deepEqual(result.taskIds, rejected);
    }
});

test('scoped reconcile rejects invalid, empty, and oversized ID lists before querying the store', async () => {
    const oversized = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    for (const taskIds of [undefined, [], ['bad-id'], oversized]) {
        const result = await reconcileScopedBasecampTodos({ ...scope, taskIds }, {
            listByIds: unexpectedCall, readTodo: unexpectedCall, readSteps: unexpectedCall,
            save: unexpectedCall, pause: unexpectedCall, now,
        });
        assert.ok('error' in result);
    }
});

test('scoped runs pace reads and stop on 429 before processing later requested tasks', async () => {
    const second = { ...scopedTask, id: otherId, basecampTodoId: '78' };
    const third = { ...scopedTask, id: '00000000-0000-4000-8000-0000000000cc', basecampTodoId: '79' };
    const calls: string[] = [];
    const result = await reconcileScopedBasecampTodos({ ...scope, taskIds: [scopedTask.id, second.id, third.id] }, {
        listByIds: async () => [third, second, scopedTask],
        async readTodo(_project, id) {
            calls.push(id);
            return id === '77'
                ? { ok: true, todo: { id, completed: false, due_on: '2026-12-07', description: '<p>Review</p>' } }
                : { ok: false, status: 429 };
        },
        readSteps: unexpectedCall,
        save: unexpectedCall,
        pause: async () => { calls.push('pause'); },
        now,
    });
    assert.deepEqual(calls, ['77', 'pause', '78']);
    assert.ok('counts' in result);
    assert.equal(result.counts.rateLimited, true);
    assert.equal(result.counts.remaining, 2);
});

test('the scoped store sends one IDs-and-organization query without the daily filters or page cap', async () => {
    let requests = 0;
    const assigneeIds = ['00000000-0000-4000-8000-0000000000cc'];
    const client = createClient('https://supabase.test', 'fixture', {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { async fetch(input, init) {
            requests += 1;
            const url = new URL(String(input));
            assert.equal(url.pathname, '/rest/v1/tasks');
            assert.equal(init?.method, 'GET');
            assert.equal(url.searchParams.get('id'), `in.(${scopedTask.id})`);
            assert.equal(url.searchParams.get('organization_id'), `eq.${task.organizationId}`);
            assert.equal(url.searchParams.get('basecamp_todo_id'), 'not.is.null');
            assert.equal(url.searchParams.get('basecamp_project_id'), 'not.is.null');
            assert.equal(url.searchParams.get('clients.status'), null);
            assert.equal(url.searchParams.get('limit'), null);
            assert.match(url.searchParams.get('select') ?? '', /parent:parent_task_id\(/);
            assert.match(url.searchParams.get('select') ?? '', /\bassignee_ids\b/);
            return Response.json([{
                id: scopedTask.id, organization_id: task.organizationId, client_id: task.clientId,
                title: task.title, basecamp_todo_id: 77, basecamp_project_id: 202, last_synced_at: null,
                parent_task_id: otherId, status: task.status, status_history: [], description: task.description,
                due_date: task.due_date, custom_fields: null, basecamp_sync_state: null, assignee_ids: assigneeIds,
                clients: { name: 'Client A', organization_id: task.organizationId, custom_fields: { basecamp_project_id: 202 } },
                parent: { id: otherId, organization_id: task.organizationId, client_id: task.clientId, basecamp_todo_id: 100, basecamp_project_id: 202 },
            }]);
        } },
    });
    const rows = await createTodoSyncSource(client, true).listByIds(task.organizationId, [scopedTask.id]);
    assert.deepEqual(rows, [{
        ...scopedTask, parentTaskId: otherId, basecampParentTodoId: '100', basecampSyncState: null, assigneeIds,
    }]);
    assert.equal(requests, 1);
});

test('the reconcile flag defaults off and only literal true reaches the dependencies', async () => {
    const never = () => assert.fail('disabled reconcile touched a dependency');
    const dependencies: TodoReconcileDependencies = {
        count: never, list: never, readTodo: never, readSteps: never, save: never, pause: never, now: never,
    };
    for (const enabled of [undefined, '', 'false', 'TRUE', '1']) {
        assert.deepEqual(await reconcileBasecampTodos(enabled, dependencies), { skipped: 'disabled' });
    }
});

test('reconcile applies changes once and skips unchanged and missing to-dos', async () => {
    const writes = [];
    let elapsed = 0;
    const dependencies: TodoReconcileDependencies = {
        count: async () => 3,
        list: async (offset, limit) => {
            assert.deepEqual([offset, limit], [0, 3]);
            return [task, {
                ...task,
                basecampTodoId: '78',
            }, { ...task, basecampTodoId: '79' }];
        },
        readTodo: async (projectId, todoId) => {
            assert.equal(projectId, '202');
            if (todoId === '79') return { ok: false, status: 404 };
            return {
                ok: true,
                todo: { id: Number(todoId), due_on: todoId === '77' ? '2026-12-11' : '2026-12-07', description: 'Review', completed: false },
            };
        },
        readSteps: async () => assert.fail('standalone to-dos do not read steps'),
        save: async (...args) => { writes.push(args); return true; },
        pause: async () => { elapsed += 1; },
        now,
    };
    assert.deepEqual(await reconcileBasecampTodos('true', dependencies), {
        checked: 3, updated: 1, missing: 1, failed: 0, conflicted: 0, remaining: 0, rateLimited: false,
    });
    assert.equal(elapsed, 2);
    assert.deepEqual(writes, [[task, {
        due_date: '2026-12-11T00:00:00.000Z',
        custom_fields: { basecamp_description_html: 'Review' },
    }, ['due_date'], now(), 'Basecamp', undefined]]);
});

test('large scans rotate across daily windows and stop on throttling', async () => {
    const offsets: number[] = [];
    let reads = 0;
    const dependencies: TodoReconcileDependencies = {
        count: async () => 500,
        list: async (offset, limit) => { offsets.push(offset); return Array(limit).fill(task); },
        readTodo: async () => { reads += 1; return { ok: false, status: 429 }; },
        readSteps: async () => assert.fail('standalone to-dos do not read steps'),
        save: async () => assert.fail('throttled read cannot write'),
        pause: async () => {},
        now,
    };
    const result = await reconcileBasecampTodos('true', dependencies);
    const tomorrow = await reconcileBasecampTodos('true', { ...dependencies, now: () => '2026-12-11T10:00:00.000Z' });
    assert.equal(reads, 2);
    assert.equal(offsets.length, 2);
    assert.notEqual(offsets[0], offsets[1]);
    assert.ok('rateLimited' in result && result.rateLimited);
    assert.ok('remaining' in tomorrow && tomorrow.remaining === 500);
});

test('cron guards disabled runs, then writes a guarded patch and activity for active linked clients', async t => {
    const original = process.env;
    t.after(() => { process.env = original; });
    process.env = {
        ...original,
        BASECAMP_RECONCILE_ENABLED: 'false',
        BASECAMP_NULL_DUE_CLEARS_APP_DATE: 'false',
        CRON_SECRET: 'cron-fixture',
        NEXT_PUBLIC_SUPABASE_URL: 'https://basecamp-reconcile.supabase.test',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-fixture',
        BASECAMP_ACCOUNT_ID: '100',
        BASECAMP_ACCESS_TOKEN: 'access-token-fixture',
    };

    const writes: Array<{ table: string; body: Record<string, unknown> }> = [];
    let readingStep = false;
    let alreadyMatches = false;
    const fetchMock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.hostname === '3.basecampapi.com') {
            assert.ok(init?.method === undefined || init.method === 'GET');
            if (readingStep) {
                assert.equal(url.pathname, '/100/recordings/100/subtasks.json');
                return Response.json([{ id: 77, title: 'Checklist title', completed: false, due_on: null, parent: { id: 100 } }]);
            }
            assert.equal(url.pathname, '/100/buckets/202/todos/77.json');
            if (alreadyMatches) {
                return Response.json({ id: 77, due_on: '2026-12-07', description: '<p>Review</p>', completed: false });
            }
            return Response.json({ id: 77, due_on: '2026-12-11', description: '<p>Revised</p>', completed: true });
        }
        assert.equal(url.origin, 'https://basecamp-reconcile.supabase.test');
        if (url.pathname === '/rest/v1/tasks' && init?.method === 'HEAD') {
            assert.equal(url.searchParams.get('clients.status'), 'eq.active');
            return new Response(null, { headers: { 'content-range': '0-0/1' } });
        }
        if (url.pathname === '/rest/v1/tasks' && init?.method === 'GET') {
            if (url.searchParams.get('id') === 'in.(parent)') {
                assert.equal(readingStep, true);
                return Response.json([{
                    id: 'parent', organization_id: task.organizationId, client_id: task.clientId, basecamp_todo_id: 100, basecamp_project_id: 202,
                }]);
            }
            assert.equal(url.searchParams.get('clients.status'), 'eq.active');
            assert.equal(url.searchParams.get('clients.custom_fields->>basecamp_project_id'), 'not.is.null');
            return Response.json([{
                id: task.id, organization_id: task.organizationId, client_id: task.clientId, title: task.title,
                basecamp_todo_id: 77, basecamp_project_id: 202, last_synced_at: null,
                parent_task_id: readingStep ? 'parent' : null,
                status: readingStep ? 'done' : 'todo',
                status_history: [],
                assignee_ids: [],
                description: task.description, due_date: task.due_date, custom_fields: { kept: true },
                clients: { name: 'Client', organization_id: task.organizationId, custom_fields: { basecamp_project_id: 202 } },
            }]);
        }
        assert.ok(init?.body);
        writes.push({ table: url.pathname, body: JSON.parse(String(init.body)) });
        if (url.pathname === '/rest/v1/tasks') {
            assert.equal(init.method, 'PATCH');
            assert.equal(url.searchParams.get('last_synced_at'), 'is.null');
            assert.equal(url.searchParams.get('basecamp_todo_id'), 'eq.77');
            assert.equal(url.searchParams.get('basecamp_project_id'), 'eq.202');
            assert.equal(url.searchParams.get('parent_task_id'), readingStep ? 'eq.parent' : 'is.null');
            assert.equal(url.searchParams.get('status'), readingStep ? 'eq.done' : 'eq.todo');
            assert.equal(url.searchParams.get('due_date'), readingStep ? null : `eq.${task.due_date}`);
            return Response.json([{ id: task.id }]);
        }
        assert.equal(url.pathname, '/rest/v1/client_activity_log');
        assert.equal(init.method, 'POST');
        return new Response(null, { status: 201 });
    });
    const { GET } = await import('../../app/api/cron/basecamp-reconcile/route');
    const url = 'https://app.test/api/cron/basecamp-reconcile';
    const authorized = () => new Request(url, { headers: { authorization: 'Bearer cron-fixture' } });
    assert.equal((await GET(new Request(url))).status, 401);
    assert.deepEqual(await (await GET(authorized())).json(), { skipped: 'disabled' });
    assert.equal(fetchMock.mock.callCount(), 0);

    process.env.BASECAMP_RECONCILE_ENABLED = 'true';
    assert.equal((await (await GET(authorized())).json()).updated, 1);
    const { last_synced_at, completed_at, status_history, ...patch } = writes[0].body;
    assert.ok(typeof last_synced_at === 'string' && Number.isFinite(Date.parse(last_synced_at)));
    assert.equal(completed_at, last_synced_at);
    assert.deepEqual(status_history, [{ status: 'done', at: last_synced_at, by: 'Basecamp' }]);
    assert.deepEqual(patch, {
        status: 'done',
        blocked_reason: null,
        due_date: '2026-12-11T00:00:00.000Z',
        description: 'Revised',
        custom_fields: { kept: true, basecamp_description_html: '<p>Revised</p>' },
    });
    assert.deepEqual(writes.slice(1).map(write => write.body.event_type), [
        'task.completed', 'task.due_date_synced', 'task.description_synced',
    ]);

    writes.length = 0;
    alreadyMatches = true;
    assert.equal((await (await GET(authorized())).json()).updated, 0);
    assert.deepEqual(writes, []);

    readingStep = true;
    assert.equal((await (await GET(authorized())).json()).updated, 1);
    const stepWrite = writes[0].body;
    assert.deepEqual(Object.keys(stepWrite).sort(), ['completed_at', 'last_synced_at', 'status', 'status_history', 'title']);
    assert.equal(stepWrite.status, 'todo');
    assert.equal(stepWrite.title, 'Checklist title');
    assert.equal(stepWrite.completed_at, null);
    assert.deepEqual(writes.slice(1).map(write => write.body.event_type), ['task.status_changed', 'task.title_synced']);
    assert.deepEqual(writes[2].body.metadata, {
        taskId: task.id, previousTitle: task.title, title: 'Checklist title', source: 'basecamp',
    });
});

test('reconcile completes and reopens to-dos and steps, preserving step notes and other open statuses', async () => {
    const dated = { ...task, custom_fields: { basecamp_description_html: task.description } };
    const roots = [
        { ...dated, id: 'root-done-remotely', basecampTodoId: '77' },
        { ...dated, id: 'root-reopened', basecampTodoId: '78', status: 'done', basecampSyncState: 'ok' },
        { ...dated, id: 'root-in-progress', basecampTodoId: '79', status: 'in_progress' },
    ];
    const step = { ...task, parentTaskId: 'parent-task', basecampParentTodoId: '100' };
    const steps = [
        { ...step, id: 'step-done-remotely', basecampTodoId: '81' },
        { ...step, id: 'step-reopened', basecampTodoId: '82', status: 'done' },
        { ...step, id: 'step-unchanged', basecampTodoId: '83', status: 'done' },
        { ...step, id: 'step-wrong-parent', basecampTodoId: '84', status: 'done' },
    ];
    const writes: Array<Parameters<TodoReconcileDependencies['save']>> = [];
    const dependencies: TodoReconcileDependencies = {
        count: async () => roots.length + steps.length,
        list: async () => [...roots, ...steps],
        readTodo: async (_projectId, id) => {
            assert.ok(roots.some(root => root.basecampTodoId === id));
            return { ok: true, todo: { id, completed: id === '77', due_on: null, description: '<p>Review</p>' } };
        },
        readSteps: async (projectId, parentId) => {
            assert.deepEqual([projectId, parentId], ['202', '100']);
            const providerSteps = [
                { id: 81, due_on: '2026-12-11', completed: true, parent: { id: 100 } },
                { id: 82, due_on: null, completed: false, parent: { id: 100 } },
                { id: 83, due_on: '2026-12-07', completed: true, parent: { id: 100 } },
                { id: 84, due_on: '2026-12-11', completed: false, parent: { id: 999 } },
            ];
            return { ok: true, steps: providerSteps.map(item => normalizeBasecampTodoStep({ ...item, title: task.title })!) };
        },
        save: async (...args) => { writes.push(args); return true; },
        pause: async () => {},
        now,
    };
    const result = await reconcileBasecampTodos('true', dependencies);
    assert.ok('updated' in result);
    assert.deepEqual([result.updated, result.missing], [4, 1]);
    assert.deepEqual(writes.map(([row, patch, , , , completion]) => [row.id, patch, completion?.status]), [
        ['root-done-remotely', { custom_fields: { basecamp_description_html: '<p>Review</p>' } }, 'done'],
        ['root-reopened', { custom_fields: { basecamp_description_html: '<p>Review</p>' } }, 'todo'],
        ['step-done-remotely', { due_date: '2026-12-11T00:00:00.000Z' }, 'done'],
        ['step-reopened', {}, 'todo'],
    ]);

    writes.length = 0;
    await reconcileBasecampTodos('true', dependencies, { clearAppDueDateWhenBasecampHasNone: true });
    assert.deepEqual(writes.find(([row]) => row.id === 'step-reopened')?.[1], { due_date: null });
    assert.deepEqual(writes.find(([row]) => row.id === 'root-reopened')?.[1], {
        due_date: null, custom_fields: { basecamp_description_html: '<p>Review</p>' },
    });
});

test('a nested app task falls back to the to-do endpoint only for a confirmed standalone Basecamp to-do', async () => {
    const child = { ...task, parentTaskId: 'parent', basecampParentTodoId: '100' };
    const flatChild = { ...child, basecampTodoId: '78' };
    const stepOutsideParent = { ...child, basecampTodoId: '79' };
    const writes: string[] = [];
    const calls: string[] = [];
    const result = await reconcileBasecampTodos('true', {
        count: async () => 2,
        list: async () => [flatChild, stepOutsideParent],
        readSteps: async (_project, parent) => { calls.push(`steps:${parent}`); return { ok: true, steps: [] }; },
        readKind: async (_project, id) => { calls.push(`kind:${id}`); return { ok: true, kind: id === '78' ? 'todo' : 'step' }; },
        readTodo: async (_project, id) => {
            calls.push(`todo:${id}`);
            return { ok: true, todo: { id, completed: true, due_on: null, description: 'Flat to-do' } };
        },
        save: async row => { writes.push(row.basecampTodoId); return true; },
        pause: async () => {},
        now,
    });
    assert.ok('updated' in result);
    assert.equal(result.updated, 1);
    assert.deepEqual(writes, ['78']);
    assert.deepEqual(calls, ['steps:100', 'kind:78', 'todo:78', 'steps:100', 'kind:79']);
});
