import assert from 'node:assert/strict';
import test from 'node:test';

import { timesheetCommentIdStore } from './timesheet-live.ts';
import { createTimesheetPerformer, type TimesheetSyncIO } from './timesheet-perform.ts';
import type { AuthorizedTimeLogContext } from './timesheet-post-route.ts';

function setup(entryId: string | null, commentId: string | null) {
    const calls: unknown[][] = [];
    const context: AuthorizedTimeLogContext = {
        authorization: { ok: true, userId: 'user', organizationId: 'org', actorName: 'Actor', clientId: 'client',
            timeLogId: 'log', organizationIsInternal: false, role: 'member', canManageIntegrations: false },
        projectId: '33', recordingId: '44', entryId,
        log: { id: 'log', organizationId: 'org', clientId: 'client', userId: 'user', taskId: 'task', date: '2026-11-17',
            hours: 1, description: 'Checked <links>', source: 'seo_pm', status: 'logged', basecampEntryId: entryId,
            basecampRecordingId: '44', selectedBasecampProjectId: '33', configuredProjectId: '33', syncEnabled: true,
            timesheetEnabled: true, cachedRecordingId: null, taskBasecampTodoId: '44', taskBasecampProjectId: '33', personId: null },
    };
    const io: TimesheetSyncIO = {
        isConfigured: () => true,
        async deleteEntry() { return false; },
        async updateEntry(id) { calls.push(['updateEntry', id]); return 'ok'; },
        async createEntry(id) { calls.push(['createEntry', id]); return { id: 55 }; },
        async listEntries() { return []; },
        async readEntry() { return 'unavailable'; },
        async createComment(project, todo, body) { calls.push(['createComment', project, todo, body]); return 66; },
        async readComment() { return { content: '<div>Old text</div>' }; },
        async updateComment(project, id, body) { calls.push(['updateComment', project, id, body]); return 'ok'; },
        async readCommentId() { return commentId; },
        async saveCommentId(log, id) { calls.push(['saveCommentId', log.id, id]); },
        async clearProviderLink() {},
        async recordError() {},
        async markSynced() {},
        async writeFingerprint() { return null; },
        async cacheRecording() {},
        async claimedEntryIds() { return []; },
    };
    return { calls, io, context, sync: async () => (await createTimesheetPerformer(io)({ createIfMissing: true }, context)).json() };
}

const comment = '<div>Checked &lt;links&gt;</div>';

test('timesheet create saves the comment id and an update changes that comment in place', async () => {
    const created = setup(null, null);
    assert.deepEqual(await created.sync(), { success: true, entryId: 55 });
    assert.deepEqual(created.calls, [['createEntry', 44], ['createComment', '33', '44', comment], ['saveCommentId', 'log', 66]]);
    const updated = setup('55', '66');
    assert.deepEqual(await updated.sync(), { success: true, entryId: '55' });
    assert.deepEqual(updated.calls, [['updateEntry', '55'], ['updateComment', '33', '66', comment]]);
});

test('timesheet updates with no comment id or unchanged comment content do not write a comment', async () => {
    for (const id of [null, '66']) {
        const w = setup('55', id);
        w.io.readComment = async () => {
            assert.equal(id, '66');
            return { content: comment };
        };
        assert.equal((await w.sync()).success, true);
        assert.deepEqual(w.calls, [['updateEntry', '55']]);
    }
});

test('only a missing saved comment is replaced and its new id is saved', async () => {
    for (const missingAt of ['read', 'update']) {
        const w = setup('55', '65');
        if (missingAt === 'read') w.io.readComment = async () => 'not_found';
        else w.io.updateComment = async () => 'not_found';
        assert.equal((await w.sync()).success, true);
        assert.deepEqual(w.calls, [['updateEntry', '55'], ['createComment', '33', '44', comment], ['saveCommentId', 'log', 66]]);
    }
});

test('a comment failure leaves timesheet sync successful and creates no replacement', async t => {
    const w = setup('55', '66');
    w.io.updateComment = async () => 'error';
    const error = t.mock.method(console, 'error', () => {});
    assert.equal((await w.sync()).success, true);
    assert.deepEqual(w.calls, [['updateEntry', '55']]);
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
        assert.deepEqual(created.calls, [['createEntry', 44], ['createComment', '33', '44', comment]]);
        const updated = setup('55', null);
        Object.assign(updated.io, store);
        assert.equal((await updated.sync()).success, true);
        assert.deepEqual(updated.calls, [['updateEntry', '55']]);
        assert.deepEqual(queries, [
            ['select', 'time_logs', 'basecamp_comment_id'], ['eq', 'id', 'log'], ['eq', 'organization_id', 'org'],
            ['update', 'time_logs', { basecamp_comment_id: 66 }], ['eq', 'id', 'log'], ['eq', 'organization_id', 'org'],
            ['select', 'time_logs', 'basecamp_comment_id'], ['eq', 'id', 'log'], ['eq', 'organization_id', 'org'],
        ]);
    }
    assert.equal(consoleError.mock.callCount(), 0);
});
