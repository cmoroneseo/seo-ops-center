import assert, { AssertionError } from 'node:assert/strict';
import test from 'node:test';
import { approvalDatabase, createDraft, editDraft, postVersion, send, submitGbp, type ApprovalDb } from '../test-support/approval-database';
import { knownFailure } from '../test-support/known-failure';
import { call, hash, later, now, owner, post } from './test-database';

const firstToken = hash('original review');
const newToken = hash('returned draft review');
const questions = [{ prompt: 'Is the campaign date correct?' }];

function readItems(db: ApprovalDb, requestId: string) {
    return db.query<{
        id: string;
        current_version_id: string;
        released_version_id: string | null;
        status: string;
        decision_locked_at: Date | null;
        decision_lock_reason: string | null;
    }>(`select id, current_version_id, released_version_id, status, decision_locked_at, decision_lock_reason
        from approval_items where request_id=$1 order by position`, [requestId]);
}

async function returnToDraft(db: ApprovalDb, requestId: string) {
    assert.deepEqual(await call(db, 'select return_approval_to_draft($1,$2,$3) result', [owner, requestId, later]), { ok: true });
}

async function approveFirstItem(db: ApprovalDb, requestId: string) {
    assert.equal((await send(db, requestId, firstToken)).ok, true);
    const { rows } = await readItems(db, requestId);
    const first = rows[0];
    const result = await submitGbp(db, firstToken, 'approved-original', rows.map(item => item.current_version_id), {
        decisions: [{ itemId: first.id, versionId: first.current_version_id, decision: 'approved' }],
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const approved = (await readItems(db, requestId)).rows[0];
    assert.equal(approved.status, 'approved');
    return approved;
}

async function editAndResend(db: ApprovalDb, requestId: string, itemId: string) {
    await returnToDraft(db, requestId);
    const [before] = (await readItems(db, requestId)).rows;
    const updated = await postVersion(db, requestId, [{ ...post('Substantively different copy'), itemId }], later);
    assert.equal(updated.ok, true, JSON.stringify(updated));
    const [edited] = (await readItems(db, requestId)).rows;
    assert.notEqual(edited.current_version_id, before.current_version_id);
    assert.equal((await send(db, requestId, newToken, later)).ok, true);
    const [released] = (await readItems(db, requestId)).rows;
    assert.equal(released.released_version_id, edited.current_version_id);
    return released;
}

// Invariant A8 / S1, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
knownFailure('a changed returned draft is pending when resent to the client', {
    invariant: 'A8 / S1',
    reason: 'resend advances the released version but carries the original approved status',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'new version decision'
        && error.actual === 'approved' && error.expected === 'pending',
}, async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db);
    const approved = await approveFirstItem(db, requestId);
    assert.equal(approved.decision_locked_at, null);
    const released = await editAndResend(db, requestId, approved.id);

    const view = await call(db, 'select get_gbp_approval_by_token($1,$2) result', [newToken, later]);
    assert.equal(view.state, 'active');
    const [item] = view.items as { status: string; decision: unknown; locked: boolean; version: { id: string } }[];
    assert.equal(item.version.id, released.current_version_id);
    assert.equal(item.decision, null);
    assert.equal(item.status, released.status);
    assert.equal(item.locked, false);
    assert.equal(released.decision_locked_at, null);
    assert.equal(item.status, 'pending', 'new version decision');
});

// Invariant A8 / S1, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
knownFailure('a client can decide on changed content after returning a locked item to draft', {
    invariant: 'A8 / S1',
    reason: 'the agency_version lock survives a draft edit and resend, so submit returns decision_locked',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'new version can be decided'
        && error.actual === 'decision_locked' && error.expected === true,
}, async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db);
    const approved = await approveFirstItem(db, requestId);

    // A staff version with identical visible content creates a real agency_version lock.
    assert.equal((await postVersion(db, requestId, [{ ...post('Original draft'), itemId: approved.id }], now)).ok, true);
    const [locked] = (await readItems(db, requestId)).rows;
    assert.equal(locked.decision_lock_reason, 'agency_version');
    assert.deepEqual(locked.decision_locked_at, new Date(now));
    const released = await editAndResend(db, requestId, approved.id);
    const submission = await submitGbp(db, newToken, 'approve-new-version', [released.current_version_id], {
        decisions: [{ itemId: released.id, versionId: released.current_version_id, decision: 'approved' }],
    }, later);

    assert.equal(submission.ok === true ? true : submission.code, true, 'new version can be decided');
    assert.equal(released.decision_locked_at, null);
    assert.equal(released.decision_lock_reason, null);
});

function immutable(error: unknown, rowType: RegExp) {
    return error instanceof Error && 'code' in error && error.code === '42501'
        && /immutable/i.test(error.message) && rowType.test(error.message);
}

function assertCleanDraftResult(result: Record<string, unknown>) {
    assert.ok(result.ok === true || (result.ok === false && typeof result.code === 'string' && result.code.length > 0),
        JSON.stringify(result));
}

// Invariant A10 / S2, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
knownFailure('resaving identical questions on a returned draft gives a clean RPC result', {
    invariant: 'A10 / S2',
    reason: 'replacing the questions cascades into an immutable approval answer',
    matches: error => immutable(error, /answer/i),
}, async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { questions });
    assert.equal((await send(db, requestId, firstToken)).ok, true);
    const [item] = (await readItems(db, requestId)).rows;
    const { rows: [question] } = await db.query<{ id: string }>('select id from approval_questions where request_id=$1', [requestId]);
    const result = await submitGbp(db, firstToken, 'answered-original', [item.current_version_id], {
        answers: [{ questionId: question.id, answer: 'Yes' }],
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal((await db.query('select id from approval_question_answers where question_id=$1', [question.id])).rows.length, 1);
    await returnToDraft(db, requestId);

    // StaffReviewDialogs sends the prompt array even when only the title changes.
    assertCleanDraftResult(await editDraft(db, requestId, { title: 'x', questions }, later));
});

// Invariant A10 / S2, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
knownFailure('removing a reviewed item from a returned draft gives a clean RPC result', {
    invariant: 'A10 / S2',
    reason: 'removing the item cascades into an immutable approval response',
    matches: error => immutable(error, /^approval responses are immutable$/i),
}, async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { items: [post('First'), { ...post('Second'), position: 2 }] });
    const item = await approveFirstItem(db, requestId);
    assert.equal((await db.query('select id from approval_responses where item_id=$1', [item.id])).rows.length, 1);
    await returnToDraft(db, requestId);

    assertCleanDraftResult(await editDraft(db, requestId, { removeItemIds: [item.id] }, later));
});

test('returning and resending without edits preserves the approved version and response', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db);
    const approved = await approveFirstItem(db, requestId);
    const responses = () => db.query('select * from approval_responses where item_id=$1', [approved.id]);
    const before = (await responses()).rows;

    await returnToDraft(db, requestId);
    assert.equal((await send(db, requestId, newToken, later)).ok, true);
    assert.deepEqual((await readItems(db, requestId)).rows, [approved]);
    assert.deepEqual((await responses()).rows, before);
});

test('draft details, questions and items can be edited before any client feedback', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { questions, items: [post('First'), { ...post('Second'), position: 2 }] });
    const { rows: [first, second] } = await readItems(db, requestId);
    assert.deepEqual(await editDraft(db, requestId, {
        title: 'Edited draft',
        questions: [{ prompt: 'Replacement question?' }],
        items: [{ ...post('Replacement first'), itemId: first.id }],
        removeItemIds: [second.id],
    }), { ok: true });
    const { rows } = await db.query(`select r.title, q.prompt, v.payload->>'title' item_title, i.status, i.released_version_id
        from approval_requests r join approval_questions q on q.request_id=r.id
        join approval_items i on i.request_id=r.id join approval_item_versions v on v.id=i.current_version_id
        where r.id=$1`, [requestId]);
    assert.deepEqual(rows, [{
        title: 'Edited draft', prompt: 'Replacement question?', item_title: 'Replacement first',
        status: 'pending', released_version_id: null,
    }]);
});
