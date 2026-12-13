import assert from 'node:assert/strict';
import test from 'node:test';

import { isBasecampConflict } from './timesheet-conflict.ts';
import { csvIdentityFor, type ProviderTimesheetEntry } from './timesheet-entry.ts';
import { timesheetCommentIdStore } from './timesheet-live.ts';
import { createTimesheetPerformer, type TimesheetSyncIO } from './timesheet-perform.ts';
import { createBasecampTimesheetPost, type AuthorizedTimeLogContext } from './timesheet-post-route.ts';

const lastSyncedEntry: ProviderTimesheetEntry = {
    id: '55', date: '2026-12-02', hours: 1, description: 'Previous notes', bucketId: '33',
    parentId: '44', parentType: 'Todo', creatorId: '9', personName: 'Timekeeper', bucketName: 'Client project',
    createdAt: '2026-12-02T18:00:00Z', updatedAt: '2026-12-02T18:00:00Z',
};
const lastSyncedFingerprint = csvIdentityFor(lastSyncedEntry);
assert.ok(lastSyncedFingerprint);

function setup(entryId: string | null, commentId: string | null) {
    const calls: unknown[][] = [];
    const provider = {
        entry: entryId ? { ...lastSyncedEntry, id: entryId } : null,
        readFailure: null as 'unavailable' | Error | null,
    };
    const context: AuthorizedTimeLogContext = {
        authorization: { ok: true, userId: 'user', organizationId: 'org', actorName: 'Actor', clientId: 'client',
            timeLogId: 'log', organizationIsInternal: false, role: 'member', canManageIntegrations: false },
        projectId: '33', recordingId: '44', entryId,
        log: { id: 'log', organizationId: 'org', clientId: 'client', userId: 'user', taskId: 'task', date: '2026-12-02',
            hours: 1, description: 'Checked <links>', source: 'seo_pm', status: 'logged', basecampEntryId: entryId,
            basecampRecordingId: '44', selectedBasecampProjectId: '33', configuredProjectId: '33', syncEnabled: true,
            timesheetEnabled: true, cachedRecordingId: null, taskBasecampTodoId: '44', taskBasecampProjectId: '33',
            personId: null, importFingerprint: entryId ? lastSyncedFingerprint : null },
    };
    const io: TimesheetSyncIO = {
        isConfigured() { calls.push(['isConfigured']); return true; },
        async deleteEntry(id) { calls.push(['deleteEntry', id]); return false; },
        async updateEntry(id, fields) {
            calls.push(['updateEntry', id, fields]);
            if (provider.entry?.id !== String(id)) return 'not_found';
            const { date, hours, description } = fields;
            provider.entry = { ...provider.entry, date, hours, description: description ?? provider.entry.description };
            return 'ok';
        },
        async createEntry(id, fields) {
            calls.push(['createEntry', id, fields]);
            const { date, hours, description } = fields;
            provider.entry = { ...lastSyncedEntry, date, hours, description: description ?? '' };
            return { id: 55 };
        },
        async listEntries(project) { calls.push(['listEntries', project]); return []; },
        async readEntry(project, id) {
            calls.push(['readEntry', project, id]);
            if (provider.readFailure instanceof Error) throw provider.readFailure;
            if (provider.readFailure) return provider.readFailure;
            return provider.entry?.id === id ? provider.entry : 'missing';
        },
        async createComment(project, todo, body) { calls.push(['createComment', project, todo, body]); return 66; },
        async readComment(project, id) { calls.push(['readComment', project, id]); return { content: '<div>Old text</div>' }; },
        async updateComment(project, id, body) { calls.push(['updateComment', project, id, body]); return 'ok'; },
        async readCommentId(log) { calls.push(['readCommentId', log.id]); return commentId; },
        async saveCommentId(log, id) { calls.push(['saveCommentId', log.id, id]); },
        async clearProviderLink(log) { calls.push(['clearProviderLink', log.id]); },
        async recordError(log, message) {
            calls.push(['recordError', log.id, message]);
            log.basecampSyncError = message;
        },
        async markSynced(log, patch) {
            calls.push(['markSynced', log.id, patch]);
            log.basecampSyncError = null;
        },
        async writeFingerprint(log, fingerprint) {
            calls.push(['writeFingerprint', log.id, fingerprint]);
            log.importFingerprint = fingerprint;
            return null;
        },
        async cacheRecording(log, id) { calls.push(['cacheRecording', log.id, id]); },
        async claimedEntryIds(org, ids) { calls.push(['claimedEntryIds', org, ids]); return []; },
    };
    const perform = createTimesheetPerformer(io);
    return {
        calls, io, context, provider, perform,
        sync: async (createIfMissing = true) => (await perform({ createIfMissing }, context)).json(),
    };
}

const comment = '<div>Checked &lt;links&gt;</div>';

function commentTestWrites(calls: unknown[][]) {
    return calls.flatMap(call => {
        if (call[0] === 'createEntry' || call[0] === 'updateEntry') return [call.slice(0, 2)];
        return ['createComment', 'updateComment', 'saveCommentId'].includes(String(call[0])) ? [call] : [];
    });
}

test('timesheet create saves the comment id and an update changes that comment in place', async () => {
    const created = setup(null, null);
    assert.deepEqual(await created.sync(), { success: true, entryId: 55 });
    assert.deepEqual(commentTestWrites(created.calls), [['createEntry', 44], ['createComment', '33', '44', comment], ['saveCommentId', 'log', 66]]);
    const updated = setup('55', '66');
    assert.deepEqual(await updated.sync(), { success: true, entryId: '55' });
    assert.deepEqual(commentTestWrites(updated.calls), [['updateEntry', '55'], ['updateComment', '33', '66', comment]]);
});

test('private time-log notes stay out of Basecamp comments and entry descriptions', async () => {
    for (const description of ['Audit', 'Checked <links>']) {
        const w = setup(null, null);
        const log = { ...w.context.log, taskTitle: 'Audit', description, note: 'Internal work notes' };
        const response = await w.perform({ createIfMissing: true }, { ...w.context, log });
        assert.deepEqual(await response.json(), { success: true, entryId: 55 });
        assert.deepEqual(w.calls.filter(([action]) => action === 'createComment'),
            description === 'Audit' ? [] : [['createComment', '33', '44', comment]]);
        assert.equal(w.provider.entry?.description, description);
        assert.doesNotMatch(JSON.stringify(w.calls), /Internal work notes/);
    }
});

test('timesheet updates with no comment id or unchanged comment content do not write a comment', async () => {
    for (const id of [null, '66']) {
        const w = setup('55', id);
        w.io.readComment = async () => {
            assert.equal(id, '66');
            return { content: comment };
        };
        assert.equal((await w.sync()).success, true);
        assert.deepEqual(commentTestWrites(w.calls), [['updateEntry', '55']]);
    }
});

test('a duration-only edit updates the existing Basecamp entry with the same date and description', async () => {
    const w = setup('55', '66');
    const { date, description } = w.context.log;
    w.provider.entry = { ...lastSyncedEntry, date, description };
    w.context.log.hours = 0.72;
    w.io.readComment = async () => ({ content: comment });

    assert.deepEqual(await w.sync(false), { success: true, entryId: '55' });
    assert.deepEqual(w.calls.filter(([operation]) => operation === 'updateEntry'), [
        ['updateEntry', '55', { date, hours: 0.72, description, personId: undefined }],
    ]);
    assert.deepEqual(commentTestWrites(w.calls), [['updateEntry', '55']]);
});

test('a duration-only edit reports a remote conflict before writing an entry or comment', async () => {
    const w = setup('55', '66');
    w.provider.entry = { ...lastSyncedEntry, hours: 1.5 };
    w.context.log.hours = 0.72;

    assert.deepEqual(await w.sync(false), { success: false, conflict: true, error: conflictMessage });
    assert.deepEqual(commentTestWrites(w.calls), []);
    assert.equal(w.context.log.basecampSyncError, conflictMessage);
});

test('only a missing saved comment is replaced and its new id is saved', async () => {
    for (const missingAt of ['read', 'update']) {
        const w = setup('55', '65');
        if (missingAt === 'read') w.io.readComment = async () => 'not_found';
        else w.io.updateComment = async () => 'not_found';
        assert.equal((await w.sync()).success, true);
        assert.deepEqual(commentTestWrites(w.calls), [['updateEntry', '55'], ['createComment', '33', '44', comment], ['saveCommentId', 'log', 66]]);
    }
});

test('an in-place edit never replaces a missing saved comment', async () => {
    for (const missingAt of ['read', 'update']) {
        const w = setup('55', '65');
        if (missingAt === 'read') w.io.readComment = async () => 'not_found';
        else w.io.updateComment = async () => 'not_found';
        assert.equal((await w.sync(false)).success, true);
        assert.deepEqual(commentTestWrites(w.calls), [['updateEntry', '55']]);
    }
});

test('a comment failure leaves timesheet sync successful and creates no replacement', async t => {
    const w = setup('55', '66');
    w.io.updateComment = async () => 'error';
    const error = t.mock.method(console, 'error', () => {});
    assert.equal((await w.sync()).success, true);
    assert.deepEqual(commentTestWrites(w.calls), [['updateEntry', '55']]);
    assert.equal(error.mock.callCount(), 1);
});

test('missing comment ID columns are local to the comment store and timesheet sync still succeeds', async t => {
    const consoleError = t.mock.method(console, 'error', () => {});
    for (const error of [{ code: '42703' }, { code: 'PGRST204' }, { message: 'column time_logs.basecamp_comment_id does not exist' }]) {
        const queries: unknown[][] = [];
        const store = timesheetCommentIdStore(() => ({
            from(table: string) {
                const q = {
                    select(column: string) { queries.push(['select', table, column]); return q; },
                    update(values: Record<string, unknown>) { queries.push(['update', table, values]); return q; },
                    eq(column: string, value: unknown) { queries.push(['eq', column, value]); return q; },
                    async maybeSingle() { return { data: null, error }; },
                    then(resolve: (result: { error: unknown }) => void) { resolve({ error }); },
                };
                return q;
            },
        }) as never);
        const created = setup(null, null);
        Object.assign(created.io, store);
        assert.equal((await created.sync()).success, true);
        assert.deepEqual(commentTestWrites(created.calls), [['createEntry', 44], ['createComment', '33', '44', comment]]);
        const updated = setup('55', null);
        Object.assign(updated.io, store);
        assert.equal((await updated.sync()).success, true);
        assert.deepEqual(commentTestWrites(updated.calls), [['updateEntry', '55']]);
        assert.deepEqual(queries, [
            ['select', 'time_logs', 'basecamp_comment_id'], ['eq', 'id', 'log'], ['eq', 'organization_id', 'org'],
            ['update', 'time_logs', { basecamp_comment_id: 66 }], ['eq', 'id', 'log'], ['eq', 'organization_id', 'org'],
            ['select', 'time_logs', 'basecamp_comment_id'], ['eq', 'id', 'log'], ['eq', 'organization_id', 'org'],
        ]);
    }
    assert.equal(consoleError.mock.callCount(), 0);
});

const conflictMessage = 'Changed in Basecamp — not overwritten';

test('a remote date change blocks both resync and bot sync, including comment writes', async () => {
    for (const createIfMissing of [false, true]) {
        const w = setup('55', '66');
        w.provider.entry = { ...lastSyncedEntry, date: '2026-11-30' };
        const response = await w.perform({ createIfMissing }, w.context);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { success: false, conflict: true, error: conflictMessage });
        assert.equal(isBasecampConflict(w.context.log.basecampSyncError), true);
        assert.deepEqual(w.calls, [
            ['isConfigured'], ['readEntry', '33', '55'], ['recordError', 'log', conflictMessage],
        ]);
    }
});

test('a matching remote fingerprint allows local changes and restamps from the updated entry', async () => {
    const w = setup('55', null);
    // Description-only remote edits are outside the CSV fingerprint.
    w.provider.entry = { ...lastSyncedEntry, description: 'Basecamp-only notes' };
    Object.assign(w.context.log, { date: '2026-12-03T00:00:00Z', hours: 2.5, personId: 9 });
    const fingerprint = csvIdentityFor({ ...lastSyncedEntry, date: '2026-12-03', hours: 2.5 });

    assert.deepEqual(await w.sync(false), { success: true, entryId: '55' });
    assert.deepEqual(w.calls, [
        ['isConfigured'],
        ['readEntry', '33', '55'],
        ['updateEntry', '55', { date: '2026-12-03', hours: 2.5, description: 'Checked <links>', personId: 9 }],
        ['markSynced', 'log', { projectId: '33', recordingId: '44' }],
        ['readEntry', '33', '55'],
        ['writeFingerprint', 'log', fingerprint],
        ['readCommentId', 'log'],
    ]);
    assert.equal(w.context.log.importFingerprint, fingerprint);
});

test('an existing entry is updated only when the remote identity matches or cannot be compared', async () => {
    for (let mask = 0; mask < 128; mask++) {
        const [localDate, localHours, remoteDate, remoteHours, createIfMissing, legacy, incomplete] =
            Array.from({ length: 7 }, (_, bit) => Boolean(mask & (1 << bit)));
        const w = setup('55', null);
        w.context.log.date = localDate ? '2026-11-30' : lastSyncedEntry.date;
        w.context.log.hours = localHours ? 1.25 + mask / 16 : lastSyncedEntry.hours;
        w.context.log.importFingerprint = legacy ? null : lastSyncedFingerprint;
        w.provider.entry = {
            ...lastSyncedEntry,
            date: remoteDate ? '2026-11-30' : lastSyncedEntry.date,
            hours: remoteHours ? 1.25 + mask / 16 : lastSyncedEntry.hours,
            personName: incomplete ? '' : lastSyncedEntry.personName,
        };

        const expectedUpdate = legacy || incomplete || (!remoteDate && !remoteHours);
        const result = await w.sync(createIfMissing);
        const operations = w.calls.map(([name]) => name);
        assert.equal(result.success, expectedUpdate, `case ${mask}`);
        assert.equal(operations.filter(name => name === 'updateEntry').length, Number(expectedUpdate), `case ${mask}`);
        assert.ok(!operations.includes('createEntry') && !operations.includes('createComment'), `case ${mask}`);
    }
});

test('a missing fingerprint or incomplete remote identity permits the legacy update after a successful read', async () => {
    for (const legacy of [false, true]) {
        const w = setup('55', null);
        w.context.log.importFingerprint = legacy ? null : lastSyncedFingerprint;
        w.provider.entry = { ...lastSyncedEntry, date: '2026-11-30', personName: legacy ? 'Timekeeper' : '' };

        assert.equal((await w.sync(false)).success, true);
        const operations = w.calls.map(([name]) => name);
        assert.deepEqual(operations, [
            'isConfigured', 'readEntry', 'updateEntry', 'markSynced', 'readEntry',
            ...(legacy ? ['writeFingerprint'] : []), 'readCommentId',
        ]);
    }
});

test('an unavailable or thrown read fails closed with a retryable error even on legacy rows', async () => {
    for (const readFailure of ['unavailable', new Error('read failed')] as const) {
        for (const fingerprint of [lastSyncedFingerprint, null]) {
            const w = setup('55', '66');
            w.context.log.importFingerprint = fingerprint;
            w.provider.readFailure = readFailure;

            const response = await w.perform({ createIfMissing: true }, w.context);
            assert.equal(response.status, 200);
            const result = await response.json();
            assert.equal(result.success, false);
            assert.equal(result.conflict, undefined);
            assert.match(result.error, /try again/i);
            assert.equal(isBasecampConflict(result.error), false);
            assert.deepEqual(w.calls, [
                ['isConfigured'], ['readEntry', '33', '55'], ['recordError', 'log', result.error],
            ]);
        }
    }
});

test('an explicit send can replace a missing entry but an in-place edit cannot', async () => {
    const w = setup('54', null);
    w.provider.entry = null;

    const failure = await w.sync(false);
    assert.equal(failure.success, false);
    assert.match(failure.error, /missing in Basecamp/);
    assert.deepEqual(w.calls.map(([name]) => name), ['isConfigured', 'readEntry', 'updateEntry', 'recordError']);

    w.calls.length = 0;
    assert.deepEqual(await w.sync(true), { success: true, entryId: 55 });
    assert.deepEqual(commentTestWrites(w.calls), [
        ['updateEntry', '54'], ['createEntry', 44], ['createComment', '33', '44', comment], ['saveCommentId', 'log', 66],
    ]);
});

test('a conflict persists across retries until the remote again matches the stored fingerprint', async () => {
    const w = setup('55', null);
    w.provider.entry = { ...lastSyncedEntry, hours: 2 };
    for (let attempt = 0; attempt < 2; attempt++) {
        assert.equal((await w.sync()).conflict, true);
        assert.equal(w.context.log.basecampSyncError, conflictMessage);
        assert.equal(w.context.log.importFingerprint, lastSyncedFingerprint);
    }
    w.provider.entry = { ...lastSyncedEntry };
    w.context.log.hours = 3;
    assert.equal((await w.sync()).success, true);
    assert.equal(w.context.log.basecampSyncError, null);
    assert.equal(w.context.log.importFingerprint, csvIdentityFor({ ...lastSyncedEntry, hours: 3 }));
});

test('the shared route returns a performer conflict without recording the same error again', async () => {
    const w = setup('55', null);
    w.provider.entry = { ...lastSyncedEntry, date: '2026-11-30' };
    const post = createBasecampTimesheetPost({
        authorizeTimeLog: async () => w.context.authorization,
        createStore: () => ({ getTimeLog: async () => w.context.log }),
        createAccessSource: () => ({
            findMembership: async () => ({ organizationIsInternal: false }),
            listConfiguredProjectIds: async () => ['33'],
        }),
        verifyEntry: async () => ({ entryId: '55', recordingId: '44' }),
        resolveRecording: async () => { throw new Error('recording is already linked'); },
        recordSyncError: async ({ message }) => { w.calls.push(['recordSyncError', message]); },
        performAuthorized: w.perform,
    });

    const response = await post(new Request('https://seo-ops.test/api/integrations/basecamp/timesheet', {
        method: 'POST',
        body: JSON.stringify({ action: 'sync', timeLogId: 'log', createIfMissing: true }),
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: false, conflict: true, error: conflictMessage });
    assert.deepEqual(w.calls, [
        ['isConfigured'], ['readEntry', '33', '55'], ['recordError', 'log', conflictMessage],
    ]);
});
