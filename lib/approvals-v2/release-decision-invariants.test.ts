import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import fc from 'fast-check';
import { approvalDatabase, createDraft, editDraft, postVersion, send, staleDecisions, submitGbp, type ApprovalDb } from '../test-support/approval-database';
import { parsePagePayload } from './page-body';
import { call, hash, later, now, owner, post } from './test-database';

// Invariant A8 / S1: an item's status (and lock) describes the client's decision on
// the copy the client is currently shown. Migration 153 routes every release of a
// new version (send, resend, release, sent-stage post) through one transition.

type ItemRow = {
    id: string;
    position: number;
    status: string;
    decision_locked_at: Date | null;
    decision_lock_reason: string | null;
    current_version_id: string;
    released_version_id: string | null;
    previous_released_version_id: string | null;
    shown_title: string | null;
};

function readItems(db: ApprovalDb, requestId: string) {
    return db.query<ItemRow>(`select i.id, i.position, i.status, i.decision_locked_at, i.decision_lock_reason,
            i.current_version_id, i.released_version_id, i.previous_released_version_id, v.payload->>'title' shown_title
        from approval_items i left join approval_item_versions v on v.id=i.released_version_id
        where i.request_id=$1 order by i.position`, [requestId]).then(result => result.rows);
}

async function readRound(db: ApprovalDb, requestId: string) {
    const { rows: [row] } = await db.query<{ round: number }>('select round from approval_requests where id=$1', [requestId]);
    return row.round;
}

async function returnToDraft(db: ApprovalDb, requestId: string, at: string) {
    assert.deepEqual(await call(db, 'select return_approval_to_draft($1,$2,$3) result', [owner, requestId, at]), { ok: true });
}

async function decide(db: ApprovalDb, token: string, key: string, requestId: string, item: ItemRow, decision: 'approved' | 'changes_requested', at = now) {
    const items = await readItems(db, requestId);
    return submitGbp(db, token, key, items.map(row => String(row.released_version_id)), {
        decisions: [{
            itemId: item.id, versionId: String(item.released_version_id), decision,
            ...(decision === 'changes_requested' ? { comment: 'Please revise the copy.' } : {}),
        }],
    }, at);
}

test('resend resets only the edited item; untouched items keep their decision and stay unlocked', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { items: [post('First'), { ...post('Second'), position: 2 }] });
    const firstToken = hash('first link');
    assert.equal((await send(db, requestId, firstToken)).ok, true);
    let [first, second] = await readItems(db, requestId);
    assert.equal((await decide(db, firstToken, 'approve-first', requestId, first, 'approved')).ok, true);
    assert.equal((await decide(db, firstToken, 'approve-second', requestId, second, 'approved')).ok, true);
    assert.equal(await readRound(db, requestId), 1);
    const [approvedFirst, approvedSecond] = await readItems(db, requestId);

    await returnToDraft(db, requestId, later);
    assert.equal((await editDraft(db, requestId, { items: [{ ...post('First, rewritten'), itemId: first.id }] }, later)).ok, true);
    const secondToken = hash('second link');
    assert.equal((await send(db, requestId, secondToken, later)).ok, true);
    [first, second] = await readItems(db, requestId);

    assert.equal(first.status, 'pending');
    assert.equal(first.decision_locked_at, null);
    assert.equal(first.shown_title, 'First, rewritten');
    assert.equal(first.previous_released_version_id, approvedFirst.released_version_id);
    assert.deepEqual(second, approvedSecond);
    assert.equal(await readRound(db, requestId), 2);
    assert.deepEqual(await staleDecisions(db, requestId), []);

    const view = await call(db, 'select get_gbp_approval_by_token($1,$2) result', [secondToken, later]);
    assert.deepEqual((view.items as { status: string; locked: boolean }[]).map(item => [item.status, item.locked]),
        [['pending', false], ['approved', false]]);
    assert.deepEqual(view.summary, { approved: 1, changesRequested: 0, pending: 1, questionsAnswered: 0, questionsTotal: 0 });
    assert.equal((await decide(db, secondToken, 'approve-rewrite', requestId, first, 'approved', later)).ok, true);
});

test('resend after editing back to the copy the client approved keeps the approval under an agency lock', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db);
    const token = hash('first link');
    assert.equal((await send(db, requestId, token)).ok, true);
    const [item] = await readItems(db, requestId);
    assert.equal((await decide(db, token, 'approve-original', requestId, item, 'approved')).ok, true);

    await returnToDraft(db, requestId, later);
    assert.deepEqual(await editDraft(db, requestId, { items: [{ ...post('Detour'), itemId: item.id }] }, later), { ok: true });
    assert.deepEqual(await editDraft(db, requestId, { items: [{ ...post('Original draft'), itemId: item.id }] }, later), { ok: true });
    assert.equal((await send(db, requestId, hash('second link'), later)).ok, true);

    const [released] = await readItems(db, requestId);
    assert.notEqual(released.released_version_id, item.released_version_id);
    assert.equal(released.status, 'approved');
    assert.equal(released.decision_lock_reason, 'agency_version');
    assert.equal(await readRound(db, requestId), 1);
    assert.deepEqual(await staleDecisions(db, requestId), []);
});

test('first send releases every item as pending and keeps round 1', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { items: [post('First'), { ...post('Second'), position: 2 }] });
    assert.equal((await send(db, requestId, hash('link'))).ok, true);
    const rows = await readItems(db, requestId);
    assert.deepEqual(rows.map(row => [row.status, row.decision_locked_at, row.previous_released_version_id, row.released_version_id === row.current_version_id]),
        [['pending', null, null, true], ['pending', null, null, true]]);
    assert.equal(await readRound(db, requestId), 1);
});

const page = parsePagePayload({
    schemaVersion: 1, pageKind: 'blog', title: 'Original draft', metaTitle: 'Search title',
    metaDescription: 'Description', slug: 'page', plannedDate: '2026-11-30', mockupAlt: 'Alt',
    body: { format: 'markdown', text: '## Start\n\nHello world.' },
});
if (!page.ok) throw new Error(page.error);
const original = { position: 1, payload: page.payload, outline: page.outline };

test('posting the copy of a staged suggestion while sent resets the decision instead of locking it', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { itemType: 'page', items: [original] });
    const token = hash('page link');
    assert.equal((await send(db, requestId, token)).ok, true);
    const view = await call(db, 'select get_approval_by_token($1,$2) result', [token, now]);
    const [shown] = view.items as { id: string; version: { id: string } }[];
    const submitted = await call(db, 'select submit_approval($1,$2,null,$3) result', [token, JSON.stringify({
        idempotencyKey: 'client-submit-1', requestHash: hash('client-submit-1'), respondentName: 'Client reviewer',
        displayedVersionIds: [shown.version.id],
        decisions: [{ itemId: shown.id, versionId: shown.version.id, decision: 'changes_requested', comment: 'Please revise the copy.' }],
        answers: [],
        comments: [{ itemId: shown.id, versionId: shown.version.id, anchorKind: 'page', body: 'Please shorten the introduction.', suggestedText: 'Shorter introduction.' }],
    }), now]);
    assert.equal(submitted.ok, true, JSON.stringify(submitted));

    const { rows: [suggestion] } = await db.query<{ id: string }>(`select id from approval_comments where request_id=$1 and suggestion_status='pending'`, [requestId]);
    const revised = { ...original.payload, title: 'Suggested title' };
    const staged = await call(db, 'select accept_approval_suggestion($1,$2,$3,null,$4,$5,$6) result',
        [owner, suggestion.id, JSON.stringify(revised), now, JSON.stringify(original.outline), shown.version.id]);
    assert.equal(staged.ok, true, JSON.stringify(staged));
    const [beforePost] = await readItems(db, requestId);
    assert.equal(beforePost.status, 'changes_requested');
    assert.equal(beforePost.released_version_id, shown.version.id);

    // Same copy as the staged suggestion, different from what the client saw.
    const posted = await postVersion(db, requestId, [{ ...original, itemId: shown.id, payload: revised, changeNote: 'Applied your suggestion' }], later);
    assert.deepEqual(posted, { ok: true, changed: true });
    const [item] = await readItems(db, requestId);
    assert.equal(item.shown_title, 'Suggested title');
    assert.equal(item.previous_released_version_id, shown.version.id);
    assert.equal(item.status, 'pending');
    assert.equal(item.decision_locked_at, null);
    assert.equal(item.decision_lock_reason, null);
    assert.equal(await readRound(db, requestId), 2);
});

// Model-based property: random send / return / edit / decide / release sequences on two items.
const titles = ['Alpha', 'Bravo', 'Charlie'] as const;
const decisions = ['approved', 'changes_requested'] as const;
type Op =
    | { kind: 'send' } | { kind: 'return' } | { kind: 'release' }
    | { kind: 'edit'; item: 0 | 1; title: typeof titles[number] }
    | { kind: 'decide'; item: 0 | 1; decision: typeof decisions[number] };
const op: fc.Arbitrary<Op> = fc.oneof(
    fc.constant({ kind: 'send' as const }),
    fc.constant({ kind: 'return' as const }),
    fc.constant({ kind: 'release' as const }),
    fc.record({ kind: fc.constant('edit' as const), item: fc.constantFrom(0 as const, 1 as const), title: fc.constantFrom(...titles) }),
    fc.record({ kind: fc.constant('decide' as const), item: fc.constantFrom(0 as const, 1 as const), decision: fc.constantFrom(...decisions) }),
);

interface ModelItem { current: string; shown: string | null; moved: boolean; status: string; locked: boolean }
interface Model { stage: 'draft' | 'sent'; round: number; token: string | null; items: [ModelItem, ModelItem] }

const day = 86_400_000;
const atDay = (offset: number) => new Date(Date.parse(now) + offset * day).toISOString();

// The specification: releasing a moved version resets changed copy, keeps (and agency-locks) a decision on identical copy.
function release(item: ModelItem) {
    if (!item.moved) return false;
    item.moved = false;
    if (item.shown === null) { item.shown = item.current; return true; }
    const changed = item.shown !== item.current;
    item.shown = item.current;
    if (changed) { item.status = 'pending'; item.locked = false; }
    else if (item.status !== 'pending') item.locked = true;
    return changed;
}

test('property: after any edit / return / resend / release sequence every decision matches the copy the client is shown', async t => {
    const db = await approvalDatabase(t);
    let runs = 0;
    const exercised = new Set<string>();
    await fc.assert(fc.asyncProperty(fc.array(op, { minLength: 4, maxLength: 18 }), async ops => {
        await db.exec('begin');
        try {
            const requestId = await createDraft(db, { items: [post('Alpha'), { ...post('Alpha'), position: 2 }] });
            const model: Model = {
                stage: 'draft', round: 1, token: null,
                items: [0, 1].map(() => ({ current: 'Alpha', shown: null, moved: true, status: 'pending', locked: false })) as [ModelItem, ModelItem],
            };
            for (const [index, next] of ops.entries()) {
                const at = atDay(index);
                const rows = await readItems(db, requestId);
                if (next.kind === 'send' && model.stage === 'draft') {
                    model.token = hash(`link-${index}`);
                    const result = await send(db, requestId, model.token, at, atDay(index + 30));
                    assert.equal(result.ok, true, JSON.stringify(result));
                    const resend = model.items.some(item => item.shown !== null);
                    const changed = model.items.map(release).some(Boolean);
                    if (resend && changed) model.round += 1;
                    model.stage = 'sent';
                    exercised.add(resend ? (changed ? 'resend-changed' : 'resend-same') : 'send');
                } else if (next.kind === 'return' && model.stage === 'sent') {
                    await returnToDraft(db, requestId, at);
                    model.stage = 'draft';
                    exercised.add('return');
                } else if (next.kind === 'edit') {
                    const item = model.items[next.item];
                    const entry = { ...post(next.title), itemId: rows[next.item].id, position: next.item + 1 };
                    if (model.stage === 'draft') {
                        assert.equal((await editDraft(db, requestId, { items: [entry] }, at)).ok, true);
                        item.current = next.title;
                        item.moved = true;
                        exercised.add('edit-draft');
                    } else {
                        const result = await postVersion(db, requestId, [{ ...entry, changeNote: 'Revised copy' }], at);
                        assert.equal(result.ok, true, JSON.stringify(result));
                        item.current = next.title;
                        item.moved = true;
                        if (release(item)) model.round += 1;
                        exercised.add('edit-sent');
                    }
                } else if (next.kind === 'decide' && model.stage === 'sent' && model.token) {
                    const item = model.items[next.item];
                    const result = await decide(db, model.token, `decide-${index}`, requestId, rows[next.item], next.decision, at);
                    if (item.locked) {
                        assert.equal(result.code, 'decision_locked', JSON.stringify(result));
                        exercised.add('decide-locked');
                    } else {
                        assert.equal(result.ok, true, JSON.stringify(result));
                        item.status = next.decision;
                        exercised.add('decide');
                    }
                } else if (next.kind === 'release' && model.stage === 'sent') {
                    const result = await call(db, 'select release_approval_revision($1,$2,$3) result', [owner, requestId, at]);
                    if (model.items.some(item => item.moved)) {
                        assert.equal(result.ok, true, JSON.stringify(result));
                        model.items.forEach(release);
                        model.round += 1;
                        exercised.add('release');
                    } else {
                        assert.equal(result.code, 'nothing_to_release');
                    }
                }

                const after = await readItems(db, requestId);
                assert.deepEqual(after.map(row => ({
                    shown: row.shown_title, status: row.status, locked: row.decision_locked_at !== null,
                })), model.items.map(item => ({ shown: item.shown, status: item.status, locked: item.locked })), `after ${JSON.stringify(next)}`);
                for (const row of after) {
                    if (row.decision_lock_reason === 'agency_version') assert.notEqual(row.status, 'pending');
                }
                assert.deepEqual(await staleDecisions(db, requestId), [], 'A8');
                assert.equal(await readRound(db, requestId), model.round);
                if (model.stage === 'sent' && model.token) {
                    const view = await call(db, 'select get_gbp_approval_by_token($1,$2) result', [model.token, at]);
                    assert.deepEqual((view.items as { status: string; locked: boolean; version: { payload: { title: string } } }[])
                        .map(item => [item.version.payload.title, item.status, item.locked]),
                    model.items.map(item => [item.shown, item.status, item.locked]));
                }
            }
            runs += 1;
        } finally {
            await db.exec('rollback');
        }
    }), {
        seed: 20261130, numRuns: 60,
        examples: [[[
            { kind: 'send' }, { kind: 'decide', item: 0, decision: 'approved' }, { kind: 'return' },
            { kind: 'edit', item: 0, title: 'Bravo' }, { kind: 'send' }, { kind: 'decide', item: 0, decision: 'approved' },
            { kind: 'edit', item: 1, title: 'Alpha' }, { kind: 'decide', item: 1, decision: 'approved' }, { kind: 'return' },
            { kind: 'edit', item: 0, title: 'Charlie' }, { kind: 'edit', item: 0, title: 'Bravo' }, { kind: 'send' },
            { kind: 'decide', item: 0, decision: 'changes_requested' }, { kind: 'release' },
        ]]],
    });
    assert.ok(runs > 0);
    for (const kind of ['send', 'return', 'edit-draft', 'edit-sent', 'decide', 'decide-locked', 'resend-changed', 'resend-same']) {
        assert.ok(exercised.has(kind), `sequences never exercised ${kind}`);
    }
});

test('schema.sql mirrors migration 153', () => {
    const migration = readFileSync(new URL('../../migrations/153_approval_release_resets_changed_items.sql', import.meta.url), 'utf8');
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    const body = migration.split('\nbegin;\n')[1].split('\ncommit;\n')[0].trim();
    assert.ok(body.includes('create or replace function public.approval_release_current_versions'));
    assert.ok(schema.includes(body));
});
