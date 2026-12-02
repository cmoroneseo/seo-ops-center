import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import fc from 'fast-check';
import { createNeedsReviewPost } from './needs-review-route.ts';

const LOG_ID = '00000000-0000-4000-8000-000000000001';
const NOW = '2026-11-24T19:00:00.000Z';
const AUDIT = { reviewed_by: 'session-user', reviewed_at: NOW };

type Deps = Parameters<typeof createNeedsReviewPost>[0];
type Entry = NonNullable<Awaited<ReturnType<Deps['findLog']>>>;
type Patch = Parameters<Deps['save']>[1];

function world(overrides: Partial<Entry> = {}, role: string | null = 'owner') {
    const entry: Entry = {
        id: LOG_ID,
        organizationId: 'entry-org',
        botKeyId: 'bot-key',
        status: 'needs_review',
        reviewedBy: null,
        voidedAt: null,
        importStatus: 'mapped',
        basecampEntryId: null,
        ...overrides,
    };
    const conditionChecks: string[] = [];
    const writes: Patch[] = [];
    const deps: Deps = {
        authenticate: async () => ({ id: 'session-user' }),
        findLog: async id => id === entry.id ? { ...entry } : null,
        async membership(organizationId, userId) {
            assert.equal(organizationId, entry.organizationId);
            assert.equal(userId, AUDIT.reviewed_by);
            return role;
        },
        async save(snapshot, patch) {
            conditionChecks.push(snapshot.status);
            if (entry.status !== 'needs_review' || entry.voidedAt || entry.importStatus === 'voided') return false;
            if ('voided_at' in patch) {
                if (entry.basecampEntryId !== null) return false;
                entry.voidedAt = patch.voided_at;
                entry.importStatus = patch.import_status;
            } else {
                entry.status = patch.status;
            }
            entry.reviewedBy = patch.reviewed_by;
            writes.push(patch);
            return true;
        },
        now: () => new Date(NOW),
    };
    const post = createNeedsReviewPost(deps);
    const postBody = (body: string, id = LOG_ID) => post(new Request('http://localhost/review', { method: 'POST', body }), id);
    return { deps, entry, writes, conditionChecks, postBody, send: (payload: unknown, id?: string) => postBody(JSON.stringify(payload), id) };
}

test('review requires a session, a valid entry ID, action and note, and a matching row', async () => {
    const signedOut = world();
    signedOut.deps.authenticate = async () => null;
    assert.equal((await signedOut.send({ action: 'accept' })).status, 401);
    assert.deepEqual(signedOut.writes, []);

    const { send, postBody, writes } = world();
    assert.equal((await send({ action: 'accept' }, 'invalid')).status, 400);
    assert.equal((await postBody('{')).status, 400);
    for (const payload of [null, {}, { action: 'delete' }, { action: 'accept', note: false },
        { action: 'void', note: null }, { action: 'void', note: 'a'.repeat(501) }]) {
        assert.equal((await send(payload)).status, 400);
    }
    assert.equal((await send({ action: 'accept' }, '00000000-0000-4000-8000-000000000002')).status, 404);
    assert.deepEqual(writes, []);
});

test('review requires owner or admin membership in the entry organization', async () => {
    for (const role of ['member', 'viewer', null]) {
        const { send, writes } = world({}, role);
        for (const action of ['accept', 'void']) {
            assert.equal((await send({ action, organizationId: 'other-org', role: 'owner', userId: 'other-user' })).status, 403);
        }
        assert.deepEqual(writes, []);
    }
});

test('review rejects non-bot and non-review rows and refuses to void time sent to Basecamp', async () => {
    for (const overrides of [{ botKeyId: null }, { status: 'paused' }, { status: 'logged' }]) {
        const { send, writes } = world(overrides);
        for (const action of ['accept', 'void']) assert.equal((await send({ action })).status, 409);
        assert.deepEqual(writes, []);
    }
    const { send, writes } = world({ basecampEntryId: 123 });
    const response = await send({ action: 'void' });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'This entry was already sent to Basecamp.' });
    assert.deepEqual(writes, []);
});

test('accept writes only logged status and audit and replays without writing', async () => {
    const { entry, send, writes, conditionChecks } = world();
    const response = await send({ action: 'accept', note: 'unused', reviewed_by: 'forged', hours: 100 });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'logged' });
    assert.equal(entry.status, 'logged');
    const replay = await send({ action: 'accept' });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { status: 'logged', alreadyAccepted: true });
    assert.deepEqual(writes, [{ ...AUDIT, status: 'logged' }]);
    assert.deepEqual(conditionChecks, ['needs_review']);
});

test('void preserves status, stores a trimmed note, and replays without writing', async () => {
    const { entry, send, writes, conditionChecks } = world({}, 'admin');
    const response = await send({ action: 'void', note: '  Duplicate timer  ' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { voided: true });
    assert.equal(entry.status, 'needs_review');
    const replay = await send({ action: 'void', note: 'replacement note' });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { voided: true, alreadyVoided: true });
    assert.equal((await send({ action: 'accept' })).status, 409);
    assert.deepEqual(writes, [{ ...AUDIT, voided_at: NOW, import_status: 'voided', review_note: 'Duplicate timer' }]);
    assert.deepEqual(conditionChecks, ['needs_review']);
});

test('either void marker makes void a zero-write replay and blocks accept', async () => {
    for (const overrides of [{ voidedAt: NOW }, { importStatus: 'voided' }]) {
        const { send, writes, conditionChecks } = world({ status: 'logged', reviewedBy: 'earlier-user', ...overrides });
        const replay = await send({ action: 'void' });
        assert.equal(replay.status, 200);
        assert.deepEqual(await replay.json(), { voided: true, alreadyVoided: true });
        assert.equal((await send({ action: 'accept' })).status, 409);
        assert.deepEqual(writes, []);
        assert.deepEqual(conditionChecks, []);
    }
});

test('void only writes provenance and audit fields for any valid note', async () => {
    const notes = fc.oneof(fc.constantFrom(undefined, '', '  ', ' x ', 'x'.repeat(500)), fc.string({ maxLength: 500 }));
    await fc.assert(fc.asyncProperty(notes, async note => {
        const { send, writes } = world();
        const response = await send({ action: 'void', note, hours: 2, elapsed_seconds: 7200, segments: [], description: 'changed' });
        assert.equal(response.status, 200);
        assert.deepEqual(writes, [{
            ...AUDIT, voided_at: NOW, import_status: 'voided', review_note: note?.trim() || 'Voided from Timesheets',
        }]);
    }));
});

test('a conditional update that lost a race re-reads once and reports the winning outcome', async () => {
    const cases = [
        { action: 'accept', change: { status: 'logged', reviewedBy: 'winner' }, result: { status: 'logged', alreadyAccepted: true } },
        { action: 'void', change: { voidedAt: NOW }, result: { voided: true, alreadyVoided: true } },
        { action: 'accept', change: { importStatus: 'voided' }, result: { error: 'This entry has been voided.' } },
        { action: 'void', change: { status: 'logged' }, result: { error: 'This timer no longer needs review.' } },
        { action: 'void', change: { basecampEntryId: 123 }, result: { error: 'This entry was already sent to Basecamp.' } },
        { action: 'accept', change: { organizationId: 'other-org', status: 'logged', reviewedBy: 'winner' },
            result: { error: 'This entry changed while you were reviewing it. Refresh and try again.' } },
    ];
    for (const { action, change, result } of cases) {
        const { deps, entry, send, writes } = world();
        let saves = 0;
        let reads = 0;
        const findLog = deps.findLog;
        deps.findLog = async id => {
            reads++;
            return findLog(id);
        };
        deps.save = async () => {
            saves++;
            Object.assign(entry, change);
            return false;
        };
        const response = await send({ action });
        assert.equal(response.status, result.error ? 409 : 200);
        assert.deepEqual(await response.json(), result);
        assert.equal(reads, 2);
        assert.equal(saves, 1);
        assert.deepEqual(writes, []);
    }
});

test('review failures return a short error without database details', async () => {
    const { deps, send } = world();
    deps.save = async () => { throw new Error('internal database error'); };
    const response = await send({ action: 'void' });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Unable to review time. Try again.' });
});

test('review wiring uses session auth and a guarded update with no delete or segment writes', () => {
    const route = readFileSync(new URL('../../app/api/timesheets/ledger/[timeLogId]/review/route.ts', import.meta.url), 'utf8');
    assert.match(route, /authenticate: getAuthenticatedActor/);
    assert.match(route, /createAdminClient\(\)\.from\('time_logs'\)\.update\(patch\)/);
    assert.match(route, /\.eq\('organization_id', log\.organizationId\)/);
    assert.match(route, /\.eq\('bot_key_id', log\.botKeyId\)/);
    assert.match(route, /\.eq\('status', 'needs_review'\)/);
    assert.match(route, /\.is\('voided_at', null\)/);
    assert.match(route, /\.neq\('import_status', 'voided'\)/);
    assert.match(route, /if \('voided_at' in patch\) query = query\.is\('basecamp_entry_id', null\)/);
    assert.doesNotMatch(route, /\.delete\(|time_log_segments|hours|elapsed_seconds|description/i);
});
