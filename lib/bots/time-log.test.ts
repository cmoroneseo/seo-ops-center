import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import fc from 'fast-check';

import type { ProviderTimesheetEntry } from '../basecamp/timesheet-entry.ts';
import { createTimesheetPerformer, type TimesheetSyncIO } from '../basecamp/timesheet-perform.ts';
import type { AuthorizedTimeLogContext } from '../basecamp/timesheet-post-route.ts';
import { handleBotRequest, type BotOperationRecord, type BotTaskRecord } from './handle.ts';
import { liveBotDeps } from './live.ts';
import { BOT_TIME_LOGS_PATH } from './scope.ts';

const migration = readFileSync(new URL('../../migrations/160_bot_time_log_merge.sql', import.meta.url), 'utf8');
const db = new PGlite();
const ORG = '10000000-0000-4000-8000-000000000001';
const KEY = '10000000-0000-4000-8000-000000000002';
const ACTOR = '10000000-0000-4000-8000-000000000003';
const PROJECT = '10000000-0000-4000-8000-000000000004';
const CLIENT = '20000000-0000-4000-8000-000000000001';
const CLIENT_B = '20000000-0000-4000-8000-000000000002';
const TASK = '30000000-0000-4000-8000-000000000001';
const TASK_B = '30000000-0000-4000-8000-000000000002';
const MISSING = '40000000-0000-4000-8000-000000000001';
const DAY = '2026-11-17';
const ACTOR_BODY = { userId: ACTOR, name: 'Carlos Morones', email: 'carlos@example.test' };
const task: BotTaskRecord = {
    id: TASK, organizationId: ORG, clientId: CLIENT, projectId: PROJECT, initiativeId: null,
    title: 'Audit', status: 'todo', completedAt: null, statusHistory: [], basecampTodoId: '42',
    basecampProjectId: '7', parentTaskId: null, category: 'technical', dueDate: null, botOperationId: null,
};

before(async () => {
    await db.exec(`
        create schema auth;
        create role anon;
        create role authenticated;
        create role service_role;
        create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
        create table public.time_logs (
          id uuid primary key default gen_random_uuid(), organization_id uuid, client_id uuid,
          project_id uuid, task_id uuid, user_id uuid, date date, hours numeric(5, 2),
          elapsed_seconds int, description text, category text, billable boolean, counts_toward_budget boolean,
          status text, source text, bot_key_id uuid, bot_operation_id uuid unique, voided_at timestamptz,
          import_status text, basecamp_entry_id bigint
        );
        create table public.time_log_segments (
          id uuid primary key default gen_random_uuid(), time_log_id uuid references time_logs(id),
          organization_id uuid, user_id uuid, started_at timestamptz, ended_at timestamptz, note text,
          check (ended_at > started_at)
        );
        create table public.bot_operations (
          id uuid primary key default gen_random_uuid(), organization_id uuid, bot_key_id uuid,
          idempotency_key text, request_hash text, status text default 'pending', locked_at timestamptz,
          task_id uuid, time_log_id uuid references time_logs(id), http_status int, response jsonb,
          unique (bot_key_id, idempotency_key)
        );
        create table public.timesheet_client_approvals (id uuid primary key, organization_id uuid, status text);
        create table public.timesheet_approval_entries (approval_id uuid, time_log_id uuid, included_minutes int);
    `);
    await db.exec(migration);
});
after(() => db.close());
beforeEach(reset);

async function reset() {
    await db.exec('truncate bot_operations, time_log_segments, time_logs, timesheet_approval_entries, timesheet_client_approvals');
}

interface LedgerRow {
    id: string;
    task_id: string | null;
    client_id: string;
    user_id: string;
    project_id: string | null;
    category: string | null;
    source: string;
    bot_operation_id: string;
    bot_key_id: string;
    bot_day_key: string | null;
    date: Date;
    hours: string;
    elapsed_seconds: number;
    description: string;
    status: string;
    basecamp_entry_id: number | null;
    basecamp_comment_id: number | null;
}

async function ledger() {
    return (await db.query<LedgerRow>('select * from time_logs')).rows;
}

function world(missingColumn?: { code?: string; message?: string }) {
    let now = new Date('2026-11-17T19:00:00Z');
    const uses: string[] = [];
    const synced: string[] = [];
    const created: string[] = [];
    const updated: Array<[string, number]> = [];
    const providerEntries = new Map<string, ProviderTimesheetEntry>();
    const fingerprints = new Map<string, string>();
    const commentCreates: string[] = [];
    const commentUpdates: Array<[string, string]> = [];
    const comments = new Map<string, string>();
    const retryReasons: string[] = [];
    let beforeRpc: ((args: Record<string, unknown>) => Promise<void>) | undefined;
    const admin = () => ({
        from(table: string) {
            let fields = '';
            let patch: Record<string, unknown> | undefined;
            const filters: Record<string, unknown> = {};
            const query = {
                update(values: Record<string, unknown>) { patch = values; return query; },
                select(columns: string) { fields = columns; return query; },
                eq(column: string, value: unknown) { filters[column] = value; return query; },
                async limit() {
                    assert.equal(table, 'time_logs');
                    assert.equal(fields, 'bot_day_key');
                    return { error: missingColumn };
                },
                async maybeSingle() {
                    if (table === 'bot_operations') {
                        assert.equal(fields, 'id');
                        const { rows } = await db.query(`update bot_operations set locked_at = $1
                            where id = $2 and status = $3 and locked_at = $4 returning id`,
                        [patch?.locked_at, filters.id, filters.status, filters.locked_at]);
                        return { data: rows[0] ?? null, error: null };
                    }
                    assert.equal(table, 'time_logs');
                    assert.equal(fields, 'id, hours, elapsed_seconds');
                    const { rows } = await db.query(`select id, hours, elapsed_seconds from time_logs
                        where organization_id = $1 and bot_day_key = $2`, [filters.organization_id, filters.bot_day_key]);
                    return { data: rows[0] ?? null, error: null };
                },
            };
            return query;
        },
        async rpc(name: string, args: Record<string, unknown>) {
            assert.equal(name, 'write_bot_time_log');
            await beforeRpc?.(args);
            const { rows } = await db.query<{ result: { status: string } }>(
                'select write_bot_time_log($1, $2, $3, $4, $5) as result',
                [args.p_operation_id, args.p_log, args.p_expected, args.p_started_at, args.p_ended_at],
            );
            if (rows[0].result.status === 'retry') retryReasons.push(args.p_expected ? 'snapshot' : 'unique');
            return { data: rows[0].result, error: null };
        },
    }) as never;
    const deps = liveBotDeps({ admin });
    deps.now = () => now;
    deps.authenticate = async () => ({ id: KEY, organizationId: ORG, name: 'SEO-Manager', revokedAt: null });
    deps.recordKeyUse = async id => { uses.push(id); };
    deps.actor = async () => ({ ...ACTOR_BODY, organizationId: ORG });
    deps.getTask = async (id, org) => {
        assert.equal(org, ORG);
        if (id === TASK) return task;
        if (id === TASK_B) return { ...task, id: TASK_B, clientId: CLIENT_B };
        return null;
    };
    deps.findClient = async (org, { clientId }) => {
        assert.equal(org, ORG);
        if (clientId !== CLIENT && clientId !== CLIENT_B) return null;
        return { id: clientId, organizationId: ORG, name: 'Client', status: 'active' };
    };
    deps.insertTask = async () => { throw new Error('finished time must not create a task'); };
    deps.saveTask = async () => { throw new Error('finished time must not modify a task'); };
    deps.completeTodo = async () => { throw new Error('finished time must not complete a to-do'); };
    const operationFields = `id, bot_key_id as "botKeyId", idempotency_key as "idempotencyKey",
        request_hash as "requestHash", status, locked_at::text as "lockedAt", task_id as "taskId",
        time_log_id as "timeLogId", http_status as "httpStatus", response`;
    deps.findOperation = async (key, idempotencyKey) => (await db.query<BotOperationRecord>(
        `select ${operationFields} from bot_operations where bot_key_id = $1 and idempotency_key = $2`, [key, idempotencyKey],
    )).rows[0] ?? null;
    deps.insertOperation = async input => (await db.query<BotOperationRecord>(
        `insert into bot_operations (organization_id, bot_key_id, idempotency_key, request_hash, locked_at)
         values ($1, $2, $3, $4, $5) on conflict do nothing returning ${operationFields}`,
        [input.organizationId, input.botKeyId, input.idempotencyKey, input.requestHash, input.lockedAt],
    )).rows[0] ?? 'conflict';
    deps.saveOperation = async (id, patch) => {
        if (patch.status === 'completed') {
            await db.query('update bot_operations set status = $2, http_status = $3, response = $4, locked_at = $5 where id = $1',
                [id, patch.status, patch.httpStatus, patch.response, patch.lockedAt]);
        } else {
            await db.query('update bot_operations set locked_at = $2 where id = $1', [id, patch.lockedAt]);
        }
    };
    deps.syncTimesheet = async id => {
        synced.push(id);
        const row = (await db.query<LedgerRow>('select * from time_logs where id = $1', [id])).rows[0];
        const context: AuthorizedTimeLogContext = {
            authorization: { ok: true, userId: ACTOR, actorName: ACTOR_BODY.name, organizationId: ORG,
                clientId: row.client_id, timeLogId: id, organizationIsInternal: true, role: 'owner', canManageIntegrations: true },
            projectId: '7', recordingId: row.task_id ? '42' : '43', entryId: row.basecamp_entry_id?.toString() ?? null,
            log: { id, organizationId: ORG, clientId: row.client_id, userId: ACTOR, taskId: row.task_id,
                date: row.date.toISOString().slice(0, 10), hours: Number(row.hours), description: row.description,
                status: row.status, source: row.source, basecampEntryId: row.basecamp_entry_id, basecampRecordingId: null,
                selectedBasecampProjectId: null, configuredProjectId: '7', syncEnabled: true, timesheetEnabled: true,
                cachedRecordingId: null, taskBasecampTodoId: row.task_id ? '42' : null, taskBasecampProjectId: '7',
                taskTitle: 'Audit', personId: null, importFingerprint: fingerprints.get(id) ?? null },
        };
        const io: TimesheetSyncIO = {
            isConfigured: () => true,
            async deleteEntry() { throw new Error('unexpected delete'); },
            async updateEntry(entryId, { date, hours, description }) {
                const key = String(entryId);
                const entry = providerEntries.get(key);
                if (!entry) return 'not_found';
                updated.push([key, hours]);
                providerEntries.set(key, { ...entry, date, hours, description: description ?? entry.description });
                return 'ok';
            },
            async createEntry(recordingId, { date, hours, description }) {
                created.push(id);
                const entryId = 900 + created.length;
                providerEntries.set(String(entryId), {
                    id: String(entryId), date, hours, description: description ?? '', bucketId: '7',
                    bucketName: 'Client project', parentId: String(recordingId), parentType: row.task_id ? 'Todo' : 'Timesheet',
                    creatorId: '99', personName: ACTOR_BODY.name, createdAt: now.toISOString(), updatedAt: now.toISOString(),
                });
                return { id: entryId };
            },
            async listEntries() { return []; },
            async readEntry(_project, entryId) { return providerEntries.get(entryId) ?? 'missing'; },
            async createComment(_project, _todo, content) {
                commentCreates.push(content);
                comments.set(String(commentCreates.length), content);
                return commentCreates.length;
            },
            async readComment(_project, commentId) { return { content: comments.get(commentId)! }; },
            async updateComment(_project, commentId, content) {
                commentUpdates.push([commentId, content]);
                comments.set(commentId, content);
                return 'ok';
            },
            async readCommentId() { return row.basecamp_comment_id?.toString() ?? null; },
            async saveCommentId(_log, commentId) {
                await db.query('update time_logs set basecamp_comment_id = $2 where id = $1', [id, commentId]);
            },
            async clearProviderLink() {},
            async recordError() {},
            async markSynced(_log, { entryId }) {
                if (entryId) await db.query('update time_logs set basecamp_entry_id = $2 where id = $1', [id, entryId]);
            },
            async writeFingerprint(log, fingerprint) { fingerprints.set(log.id, fingerprint); return null; },
            async cacheRecording() {},
            async claimedEntryIds() { return []; },
        };
        const response = await createTimesheetPerformer(io)({ createIfMissing: true }, context);
        const result = await response.json();
        assert.equal(result.success, true);
        return { status: 'pushed', providerId: String(result.entryId) };
    };
    return {
        deps, uses, synced, created, updated, commentCreates, commentUpdates, retryReasons,
        setNow(value: string) { now = new Date(value); },
        beforeRpc(hook: typeof beforeRpc) { beforeRpc = hook; },
        send: (body: Record<string, unknown>) => handleBotRequest(new Request(`https://app.example.test${BOT_TIME_LOGS_PATH}`, {
            method: 'POST', headers: { Authorization: 'Bearer seo_bot_example' }, body: JSON.stringify(body),
        }), deps),
    };
}

const payload = { idempotencyKey: 'finished-001', taskId: TASK, date: DAY, minutes: 25, description: 'Audit redirects' };
const stretchPayload = { idempotencyKey: 'finished-001', taskId: TASK, date: DAY, startTime: '08:00', endTime: '08:25', description: 'Audit redirects' };

async function rejects(response: Response, status: number, code: string, error?: string) {
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    assert.equal(body.code, code);
    if (error) assert.equal(body.error, error);
}

test('migration 160 is mirrored, idempotent, and reserves one slot per non-null day key', async () => {
    assert.match(migration, /NOT APPLIED — needs Carlos's separate approval/);
    assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').includes(migration.trim()));
    await db.exec(migration);
    await db.exec("insert into time_logs (bot_day_key) values ('a'), (null), (null)");
    await assert.rejects(db.exec("insert into time_logs (bot_day_key) values ('a')"), /time_logs_bot_day_key_unique/);
    assert.equal((await ledger()).length, 3);
    assert.equal((await db.query(`select has_function_privilege('authenticated',
        'public.write_bot_time_log(uuid,jsonb,jsonb,timestamptz,timestamptz)', 'execute') as allowed`)).rows[0].allowed, false);
});

test('migration 160 checks for a missing table and incompatible existing column types', async () => {
    const minimal = new PGlite();
    try {
        await assert.rejects(minimal.exec(migration), /time_logs must exist/);
        await minimal.exec('rollback; create table time_logs (bot_day_key integer)');
        await assert.rejects(minimal.exec(migration), /bot_day_key must be text/);
        await minimal.exec('rollback; alter table time_logs alter column bot_day_key type text; alter table time_logs add column basecamp_comment_id text');
        await assert.rejects(minimal.exec(migration), /basecamp_comment_id must be bigint/);
    } finally {
        await minimal.close();
    }
});

test('finished-work validation rejects invalid shapes, days, durations and descriptions without writes', async () => {
    const w = world();
    for (const patch of [
        { idempotencyKey: 'short' }, { taskId: undefined }, { taskId: 'bad-uuid' }, { clientId: CLIENT },
        { minutes: undefined }, { startTime: '08:00', endTime: '09:00' }, { minutes: undefined, startTime: '08:00' },
        { minutes: undefined, startTime: '8:00', endTime: '09:00' },
        { minutes: undefined, startTime: '08:00', endTime: '24:00' },
        { minutes: undefined, startTime: '08:00', endTime: '08:00' },
        { minutes: undefined, startTime: '23:30', endTime: '00:15' },
        { minutes: undefined, startTime: '00:30', endTime: '12:31' },
        { minutes: undefined, date: '2026-10-04', timeZone: 'Australia/Sydney', startTime: '02:30', endTime: '03:30' },
        { minutes: 721 }, { minutes: 0 }, { minutes: 1.5 }, { minutes: '30' },
        { date: '2026-11-18' }, { date: '2026-09-17' }, { date: '2026-02-30' }, { date: undefined },
        { timeZone: 'Mars/Olympus' }, { timeZone: '+00:00' }, { timeZone: false },
        { description: ' \r\n ' }, { description: undefined }, { billable: 'false' }, { countsTowardBudget: null },
    ]) await rejects(await w.send({ ...payload, ...patch }), 400, 'invalid_request');
    for (const field of ['extra', 'userId', 'complete']) {
        await rejects(await w.send({ ...payload, [field]: true }), 400, 'unknown_field', `Unknown field: ${field}`);
    }
    await rejects(await w.send({ ...payload, description: 'x'.repeat(401) }), 400, 'description_too_long',
        'Description must be 400 characters or fewer and at most 6 lines (this one has 401 characters and 1 line).');
    await rejects(await w.send({ ...payload, description: 'a\r\nb\nc\nd\ne\nf\ng' }), 400, 'description_too_long',
        'Description must be 400 characters or fewer and at most 6 lines (this one has 13 characters and 7 lines).');
    assert.equal((await ledger()).length, 0);
    assert.deepEqual(w.uses, []);
    assert.equal((await db.query('select id from bot_operations')).rows.length, 0);
});

test('finished logs accept 400 characters, six lines, 720 minutes and day 60 in the requested zone', async () => {
    const w = world();
    const description = 'a\nb\nc\nd\ne\n' + '🙂'.repeat(390);
    const answer = await w.send({ ...payload, date: '2026-09-18', minutes: 720, description, billable: false, countsTowardBudget: false });
    assert.equal(answer.status, 201);
    const body = await answer.json();
    assert.equal(body.timeLog.description, description);
    assert.equal(body.timeLog.hours, 12);
    assert.equal(body.timeLog.billable, false);
    assert.equal(body.timeLog.countsTowardBudget, false);
    assert.equal((await w.send({ ...payload, idempotencyKey: 'tokyo-day', date: '2026-11-18', timeZone: 'Asia/Tokyo' })).status, 201);
    assert.equal((await w.send({ ...stretchPayload, idempotencyKey: 'single-minute', endTime: '08:01' })).status, 201);
});

test('missing and inactive targets are rejected and a missing day key column returns 503 without a write', async () => {
    const w = world();
    await rejects(await w.send({ ...payload, taskId: MISSING }), 404, 'task_not_found');
    await rejects(await w.send({ ...payload, idempotencyKey: 'missing-client', taskId: undefined, clientId: MISSING }), 404, 'client_not_found');
    w.deps.findClient = async () => ({ id: CLIENT, name: 'Client', organizationId: ORG, status: 'inactive' });
    await rejects(await w.send({ ...payload, idempotencyKey: 'inactive-client', taskId: undefined, clientId: CLIENT }), 409, 'client_inactive');
    await rejects(await w.send({ ...payload, idempotencyKey: 'inactive-task' }), 409, 'client_inactive');
    const operations = (await db.query('select id from bot_operations')).rows;
    for (const error of [{ code: '42703' }, { code: 'PGRST204' }, { message: 'column time_logs.bot_day_key does not exist' }]) {
        const unmigrated = world(error);
        await rejects(await unmigrated.send({ ...payload, idempotencyKey: 'schema-unavailable' }), 503, 'time_log_unavailable', 'Logging time needs a database update.');
        assert.deepEqual(unmigrated.uses, []);
        assert.deepEqual(unmigrated.synced, []);
    }
    assert.deepEqual((await db.query('select id from bot_operations')).rows, operations);
    assert.deepEqual(await ledger(), []);
});

test('task stretches create and merge into one entry and update the existing Basecamp comment', async () => {
    const w = world();
    const first = await w.send({ ...stretchPayload, description: '  Audit redirects\r\nCheck sitemap  ' });
    assert.equal(first.status, 201);
    const a = await first.json();
    assert.deepEqual(a.actor, ACTOR_BODY);
    assert.equal(a.bot, 'SEO-Manager');
    assert.equal(a.merged, false);
    assert.deepEqual(a.added, { minutes: 25, startedAt: '2026-11-17T16:00:00.000Z', endedAt: '2026-11-17T16:25:00.000Z' });
    assert.equal(a.task.id, TASK);
    assert.match(a.timeLog.taskUrl, new RegExp(TASK));
    assert.equal(a.timeLog.hours, 0.42);
    assert.equal(a.timeLog.minutes, 25);
    assert.equal(a.timeLog.description, 'Audit redirects\nCheck sitemap');
    assert.equal(a.timeLog.status, 'logged');
    assert.equal(a.timeLog.basecampEntryId, '901');
    assert.deepEqual(a.timeLog.basecamp, { status: 'pushed' });

    const merged = await w.send({ ...stretchPayload, idempotencyKey: 'finished-002', startTime: '08:25', endTime: '09:00',
        description: 'Check sitemap\nValidate canonicals\nValidate canonicals', billable: false });
    assert.equal(merged.status, 200);
    const b = await merged.json();
    assert.equal(b.merged, true);
    assert.equal(b.timeLog.id, a.timeLog.id);
    assert.equal(b.timeLog.hours, 1);
    assert.equal(b.timeLog.minutes, 60);
    assert.equal(b.timeLog.billable, true);
    assert.equal(b.timeLog.description, 'Audit redirects\nCheck sitemap\nValidate canonicals');
    assert.deepEqual(b.timeLog.stretches.map((item: { note: string }) => item.note), [a.timeLog.description, 'Check sitemap\nValidate canonicals\nValidate canonicals']);
    assert.equal(b.timeLog.basecampEntryId, '901');
    assert.deepEqual(w.created, [a.timeLog.id]);
    assert.deepEqual(w.updated, [['901', 1]]);
    assert.deepEqual(w.commentCreates, ['<div>Audit redirects</div><div>Check sitemap</div>']);
    assert.deepEqual(w.commentUpdates, [['1', '<div>Audit redirects</div><div>Check sitemap</div><div>Validate canonicals</div>']]);
    const [row] = await ledger();
    assert.equal(row.elapsed_seconds, 3600);
    assert.equal(row.bot_day_key, `${KEY}:task:${TASK}:${DAY}`);
    assert.equal(row.user_id, ACTOR);
    assert.equal(row.client_id, CLIENT);
    assert.equal(row.project_id, PROJECT);
    assert.equal(row.category, 'technical');
    assert.equal(row.source, 'seo_pm');
    assert.equal(row.bot_key_id, KEY);
    assert.equal(row.bot_operation_id, (await w.deps.findOperation(KEY, stretchPayload.idempotencyKey))?.id);

    w.setNow('2027-03-01T18:00:00Z');
    const replay = await w.send({ ...stretchPayload, description: 'Audit redirects\nCheck sitemap', timeZone: 'America/Los_Angeles', billable: true });
    assert.equal(replay.status, 201);
    assert.equal(replay.headers.get('Idempotent-Replayed'), 'true');
    assert.deepEqual(await replay.json(), a);
    assert.deepEqual(w.synced, [a.timeLog.id, a.timeLog.id]);
    assert.equal(w.uses.length, 2);
    await rejects(await w.send(stretchPayload), 409, 'idempotency_conflict');
});

test('client-only time keeps its own slot and minutes-only logs have no stretches', async () => {
    const w = world();
    await db.query(`insert into time_logs (organization_id, client_id, task_id, date, hours, elapsed_seconds, status, bot_key_id) values
        ($1, $2, $3, $4, 1, 3600, 'logged', $5)`, [ORG, CLIENT, TASK, DAY, KEY]);
    const base = { ...payload, taskId: undefined, clientId: CLIENT };
    const first = await w.send(base);
    assert.equal(first.status, 201);
    const a = await first.json();
    assert.deepEqual(a.added, { minutes: 25 });
    assert.equal(a.task, undefined);
    assert.equal(a.timeLog.taskUrl, undefined);
    assert.equal(a.timeLog.taskId, null);
    assert.deepEqual(a.timeLog.stretches, []);
    const merged = await w.send({ ...base, idempotencyKey: 'client-more' });
    assert.equal(merged.status, 200);
    assert.equal((await merged.json()).timeLog.id, a.timeLog.id);
    assert.equal((await w.send({ ...base, idempotencyKey: 'client-next-day', date: '2026-11-16' })).status, 201);
    assert.equal((await w.send({ ...payload, idempotencyKey: 'task-own-row' })).status, 201);
    const rows = await ledger();
    assert.equal(rows.length, 4);
    assert.equal(rows.find(row => row.id === a.timeLog.id)?.bot_day_key, `${KEY}:client:${CLIENT}:${DAY}`);
    assert.equal(rows.find(row => row.bot_day_key == null)?.elapsed_seconds, 3600);
    assert.equal(rows.find(row => row.id === a.timeLog.id)?.elapsed_seconds, 3000);
});

test('voided, non-logged and approved rows release their slots while keeping their time and notes', async () => {
    for (const reason of ['voided_at', 'import_status', 'status', 'approval'] as const) {
        await reset();
        const w = world();
        const old = (await (await w.send(stretchPayload)).json()).timeLog;
        if (reason === 'approval') {
            await db.query("insert into timesheet_client_approvals values ($1, $2, 'approved')", [MISSING, ORG]);
            await db.query('insert into timesheet_approval_entries values ($1, $2, 25)', [MISSING, old.id]);
        } else {
            const assignment = { voided_at: 'voided_at = now()', import_status: "import_status = 'voided'", status: "status = 'needs_review'" };
            await db.query(`update time_logs set ${assignment[reason]} where id = $1`, [old.id]);
        }
        const before = (await ledger())[0];
        const next = await w.send({ ...stretchPayload, idempotencyKey: 'fresh-slot', description: 'More work' });
        assert.equal(next.status, 201, reason);
        const fresh = (await next.json()).timeLog;
        assert.notEqual(fresh.id, old.id);
        assert.deepEqual((await ledger()).find(row => row.id === old.id), { ...before, bot_day_key: null });
        assert.deepEqual((await db.query('select note from time_log_segments where time_log_id = $1', [old.id])).rows, [{ note: 'Audit redirects' }]);
        if (reason === 'approval') {
            assert.deepEqual((await db.query('select included_minutes from timesheet_approval_entries')).rows, [{ included_minutes: 25 }]);
        }
    }
});

test('an overlapping stretch has no ledger effect and human-edited hours are the new baseline', async () => {
    const w = world();
    const first = (await (await w.send(stretchPayload)).json()).timeLog;
    const before = await ledger();
    await rejects(await w.send({ ...stretchPayload, idempotencyKey: 'overlapping', startTime: '08:24', endTime: '08:40' }), 409, 'overlapping_time');
    assert.deepEqual(await ledger(), before);
    assert.equal((await db.query('select id from time_log_segments')).rows.length, 1);
    assert.equal(w.synced.length, 1);
    await db.query('update time_logs set hours = 1.23 where id = $1', [first.id]);
    const response = await w.send({ ...payload, idempotencyKey: 'after-human-edit', minutes: 9 });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).timeLog.hours, 1.38);
    assert.equal((await ledger())[0].elapsed_seconds, 4968);
});

test('a segment insert failure rolls back the ledger and allows a clean retry', async () => {
    const w = world();
    w.beforeRpc(async args => {
        w.beforeRpc(undefined);
        args.p_ended_at = args.p_started_at;
    });
    await rejects(await w.send(stretchPayload), 500, 'internal');
    assert.deepEqual(await ledger(), []);
    assert.deepEqual(w.synced, []);
    assert.equal((await w.deps.findOperation(KEY, stretchPayload.idempotencyKey))?.timeLogId, null);
    w.setNow('2026-11-17T19:02:00Z');
    assert.equal((await w.send(stretchPayload)).status, 201);
    assert.equal((await ledger())[0].elapsed_seconds, 1500);
    assert.equal(w.synced.length, 1);
});

test('unique and stale snapshot races re-read and serialize Basecamp sync without losing time', async () => {
    const w = world();
    const results = await Promise.all([w.send(payload), w.send({ ...payload, idempotencyKey: 'parallel-log', minutes: 15 })]);
    assert.deepEqual(results.map(response => response.status).sort(), [200, 201]);
    assert.ok(w.retryReasons.includes('unique'));
    assert.equal(w.created.length, 1);
    assert.equal((await ledger())[0].elapsed_seconds, 2400);
    w.beforeRpc(async () => {
        w.beforeRpc(undefined);
        await db.exec('update time_logs set hours = 2.00');
    });
    const answer = await w.send({ ...payload, idempotencyKey: 'concurrent-edit', minutes: 5 });
    assert.equal(answer.status, 200);
    assert.ok(w.retryReasons.includes('snapshot'));
    assert.equal((await ledger())[0].elapsed_seconds, 7500);
    assert.equal(w.created.length, 1);
});

test('retrying after losing the operation response cannot reapply time or send Basecamp again', async () => {
    const w = world();
    const saveOperation = w.deps.saveOperation;
    w.deps.saveOperation = async (id, patch) => {
        if (patch.status === 'completed') throw new Error('simulated response persistence failure');
        await saveOperation(id, patch);
    };
    assert.equal((await w.send(payload)).status, 500);
    w.deps.saveOperation = saveOperation;
    assert.equal((await w.send(payload)).status, 409);
    await db.exec("update bot_operations set locked_at = '1970-01-01'");
    assert.equal((await w.send({ ...payload, idempotencyKey: 'move-on-001', minutes: 10 })).status, 200);
    const attempts = await Promise.all([w.send(payload), w.send(payload)]);
    const retried = attempts.find(response => response.status === 201);
    assert.ok(retried);
    for (const other of attempts.filter(response => response !== retried)) {
        if (other.status === 201) assert.equal(other.headers.get('Idempotent-Replayed'), 'true');
        else await rejects(other, 409, 'idempotency_in_progress');
    }
    const recovered = await retried.json();
    assert.equal(recovered.timeLog.minutes, 25);
    assert.equal(recovered.timeLog.basecampEntryId, '901');
    assert.equal(recovered.timeLog.basecamp.status, 'not_sent');
    assert.equal((await ledger())[0].elapsed_seconds, 2100);
    assert.equal(w.synced.length, 2);
});

test('property: arbitrary accepted logs, replays and conflicts conserve seconds per target day', async () => {
    const operations = fc.array(fc.record({
        target: fc.integer({ min: 0, max: 3 }), day: fc.integer({ min: 0, max: 2 }),
        minutes: fc.integer({ min: 1, max: 720 }), timed: fc.boolean(),
        retry: fc.constantFrom('new', 'new', 'new', 'replay', 'conflict'), prior: fc.nat(30),
    }), { minLength: 1, maxLength: 24 });
    await fc.assert(fc.asyncProperty(operations, async schedule => {
        await reset();
        const w = world();
        const accepted = new Map<string, number>();
        const originals: Array<{ request: Record<string, unknown>; response: unknown; status: number }> = [];
        for (const [index, item] of schedule.entries()) {
            if (item.retry !== 'new' && originals.length) {
                const original = originals[item.prior % originals.length];
                if (item.retry === 'conflict') {
                    await rejects(await w.send({ ...original.request, description: 'A conflicting description' }), 409, 'idempotency_conflict');
                } else {
                    const replay = await w.send(original.request);
                    assert.equal(replay.status, original.status);
                    assert.equal(replay.headers.get('Idempotent-Replayed'), 'true');
                    assert.deepEqual(await replay.json(), original.response);
                }
                continue;
            }
            const target = [{ taskId: TASK }, { taskId: TASK_B }, { clientId: CLIENT }, { clientId: CLIENT_B }][item.target];
            const scope = target.taskId ? `task:${target.taskId}` : `client:${target.clientId}`;
            const date = `2026-11-${14 + item.day}`;
            // Each timed call gets a distinct five-minute window.
            const hour = String(8 + Math.floor(index / 12)).padStart(2, '0');
            const start = (index % 12) * 5;
            const time = item.timed ? { startTime: `${hour}:${String(start).padStart(2, '0')}`,
                endTime: `${hour}:${String(start + 4).padStart(2, '0')}` } : { minutes: item.minutes };
            const request = { idempotencyKey: `property-${index}`, ...target, date, ...time, description: `Work ${index}` };
            const key = `${KEY}:${scope}:${date}`;
            const prior = accepted.get(key) ?? 0;
            const response = await w.send(request);
            const body = await response.json();
            assert.equal(response.status, prior ? 200 : 201, JSON.stringify(body));
            originals.push({ request, response: body, status: response.status });
            accepted.set(key, prior + (item.timed ? 4 : item.minutes) * 60);
        }
        const rows = await ledger();
        assert.equal(rows.length, accepted.size);
        assert.deepEqual(new Map(rows.map(row => [row.bot_day_key, row.elapsed_seconds])), accepted);
        assert.equal(w.synced.length, originals.length);
        assert.equal(new Set(w.created).size, w.created.length);
        assert.equal(w.created.length, rows.length);
    }), { seed: 20261201, numRuns: 50 });
});
