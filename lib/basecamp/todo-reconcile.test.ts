import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileBasecampTodos, type TodoReconcileDependencies } from './todo-reconcile';

const task = {
    id: 'task-a', organizationId: 'org-a', clientId: 'client-a', title: 'Review',
    basecampTodoId: '77', basecampProjectId: '202', lastSyncedAt: null,
    due_date: '2026-12-07T00:00:00.000Z', description: 'Review', custom_fields: null,
};
const now = () => '2026-12-10T10:00:00.000Z';

test('the reconcile flag defaults off and only literal true reaches the dependencies', async () => {
    const never = () => assert.fail('disabled reconcile touched a dependency');
    const dependencies: TodoReconcileDependencies = {
        count: never, list: never, readTodo: never, save: never, pause: never, now: never,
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
                custom_fields: { basecamp_description_html: 'Review' },
            }, { ...task, basecampTodoId: '79' }];
        },
        readTodo: async (projectId, todoId) => {
            assert.equal(projectId, '202');
            if (todoId === '79') return { ok: false, status: 404 };
            return {
                ok: true,
                todo: { id: Number(todoId), due_on: todoId === '77' ? '2026-12-11' : '2026-12-07', description: 'Review' },
            };
        },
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
    }, ['due_date', 'basecamp_description_html'], now(), 'Basecamp']]);
});

test('large scans rotate across daily windows and stop on throttling', async () => {
    const offsets: number[] = [];
    let reads = 0;
    const dependencies: TodoReconcileDependencies = {
        count: async () => 500,
        list: async (offset, limit) => { offsets.push(offset); return Array(limit).fill(task); },
        readTodo: async () => { reads += 1; return { ok: false, status: 429 }; },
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
        CRON_SECRET: 'cron-fixture',
        NEXT_PUBLIC_SUPABASE_URL: 'https://basecamp-reconcile.supabase.test',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-fixture',
        BASECAMP_ACCOUNT_ID: '100',
        BASECAMP_ACCESS_TOKEN: 'access-token-fixture',
    };

    const writes: Array<{ table: string; body: Record<string, unknown> }> = [];
    const fetchMock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.hostname === '3.basecampapi.com') {
            assert.equal(url.pathname, '/100/buckets/202/todos/77.json');
            assert.ok(init?.method === undefined || init.method === 'GET');
            return Response.json({ id: 77, due_on: '2026-12-11', description: '<p>Revised</p>' });
        }
        assert.equal(url.origin, 'https://basecamp-reconcile.supabase.test');
        if (url.pathname === '/rest/v1/tasks' && init?.method === 'HEAD') {
            assert.equal(url.searchParams.get('clients.status'), 'eq.active');
            return new Response(null, { headers: { 'content-range': '0-0/1' } });
        }
        if (url.pathname === '/rest/v1/tasks' && init?.method === 'GET') {
            assert.equal(url.searchParams.get('clients.status'), 'eq.active');
            assert.equal(url.searchParams.get('clients.custom_fields->>basecamp_project_id'), 'not.is.null');
            return Response.json([{
                id: task.id, organization_id: task.organizationId, client_id: task.clientId, title: task.title,
                basecamp_todo_id: 77, basecamp_project_id: 202, last_synced_at: null,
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
            assert.equal(url.searchParams.get('due_date'), `eq.${task.due_date}`);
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
    const { last_synced_at, ...patch } = writes[0].body;
    assert.ok(typeof last_synced_at === 'string' && Number.isFinite(Date.parse(last_synced_at)));
    assert.deepEqual(patch, {
        due_date: '2026-12-11T00:00:00.000Z',
        description: 'Revised',
        custom_fields: { kept: true, basecamp_description_html: '<p>Revised</p>' },
    });
    assert.deepEqual(writes.slice(1).map(write => write.body.event_type), [
        'task.due_date_synced', 'task.description_synced',
    ]);
});
