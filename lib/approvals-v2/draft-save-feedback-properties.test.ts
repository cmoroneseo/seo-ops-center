import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import fc from 'fast-check';
import { approvalDatabase, createDraft, editDraft, send, submitGbp, type ApprovalDb } from '../test-support/approval-database';
import { call, hash, later, now, owner, post } from './test-database';

// Invariant A10 / S2 (migration 154): a draft save never deletes or alters a client
// answer, response or event, and always returns { ok: true } or a clean { ok: false, code }.

const prompts = ['Is the date right?', 'Is the offer right?', 'Any photo notes?', 'Reworded question?', 'Brand new question?'] as const;
const created = prompts.slice(0, 3);
const cleanCodes = new Set(['has_client_feedback', 'invalid_request', 'out_of_scope']);
// Client rows. Item versions are staff rows and go with an item removed before any feedback.
const immutable = ['approval_question_answers', 'approval_responses', 'approval_events', 'approval_submissions'] as const;

async function rows(db: ApprovalDb, table: string, requestId: string) {
    const { rows: result } = await db.query<{ row: Record<string, unknown> }>(
        `select to_jsonb(t) row from ${table} t where request_id=$1 order by id`, [requestId]);
    return result.map(entry => entry.row);
}

async function snapshot(db: ApprovalDb, requestId: string) {
    const entries = await Promise.all([...immutable, 'approval_questions', 'approval_items', 'approval_requests'].map(async table =>
        [table, table === 'approval_requests'
            ? (await db.query<{ row: Record<string, unknown> }>('select to_jsonb(t) - \'updated_at\' row from approval_requests t where id=$1', [requestId])).rows.map(r => r.row)
            : await rows(db, table, requestId)] as const));
    return Object.fromEntries(entries) as Record<string, Record<string, unknown>[]>;
}

const question = fc.record({
    prompt: fc.constantFrom(...prompts),
    itemPosition: fc.option(fc.constantFrom(1, 2), { nil: undefined }),
}).map(({ prompt, itemPosition }) => itemPosition === undefined ? { prompt } : { prompt, itemPosition });

const patch = fc.record({
    title: fc.option(fc.constantFrom('Renamed review', 'Review'), { nil: undefined }),
    questions: fc.option(fc.array(question, { maxLength: 5 }), { nil: undefined }),
    removeItems: fc.subarray([0, 1]),
    editItem: fc.option(fc.constantFrom(0, 1), { nil: undefined }),
});

const scenario = fc.record({
    answered: fc.subarray([0, 1, 2]),
    decided: fc.subarray([0, 1]),
    saves: fc.array(patch, { minLength: 1, maxLength: 5 }),
});

test('property: draft saves after client feedback never touch client rows and never surface a raw Postgres error', async t => {
    const db = await approvalDatabase(t);
    const seen = new Set<string>();
    await fc.assert(fc.asyncProperty(scenario, async ({ answered, decided, saves }) => {
        await db.exec('begin');
        try {
            const requestId = await createDraft(db, {
                items: [post('First'), { ...post('Second'), position: 2 }],
                questions: created.map((prompt, index) => index === 2 ? { prompt, itemPosition: 1 } : { prompt }),
            });
            const token = hash('feedback link');
            assert.equal((await send(db, requestId, token)).ok, true);
            const items = (await db.query<{ id: string; released_version_id: string }>(
                'select id, released_version_id from approval_items where request_id=$1 order by position', [requestId])).rows;
            const questions = (await db.query<{ id: string }>(
                'select id from approval_questions where request_id=$1 order by position', [requestId])).rows;
            if (answered.length || decided.length) {
                const result = await submitGbp(db, token, 'client-feedback', items.map(item => item.released_version_id), {
                    answers: answered.map(index => ({ questionId: questions[index].id, answer: `Answer ${index}` })),
                    decisions: decided.map(index => ({ itemId: items[index].id, versionId: items[index].released_version_id, decision: 'approved' as const })),
                });
                assert.equal(result.ok, true, JSON.stringify(result));
            }
            assert.deepEqual(await call(db, 'select return_approval_to_draft($1,$2,$3) result', [owner, requestId, later]), { ok: true });
            const clientRows = await snapshot(db, requestId);

            for (const [index, save] of saves.entries()) {
                const before = await snapshot(db, requestId);
                const current = (await db.query<{ id: string }>('select id from approval_items where request_id=$1 order by position', [requestId])).rows;
                const body: Record<string, unknown> = {};
                if (save.title !== undefined) body.title = save.title;
                if (save.questions !== undefined) body.questions = save.questions;
                const removeItemIds = save.removeItems.flatMap(position => current[position] ? [current[position].id] : []);
                if (removeItemIds.length) body.removeItemIds = removeItemIds;
                const edited = save.editItem === undefined ? undefined : current[save.editItem];
                if (edited && !removeItemIds.includes(edited.id)) body.items = [{ ...post(`Edited ${index}`), itemId: edited.id }];

                // call() rejects on a raw Postgres error, which fails the property.
                const result = await editDraft(db, requestId, body, later);
                const after = await snapshot(db, requestId);
                if (result.ok === true) {
                    assert.deepEqual(result, { ok: true });
                    seen.add('ok');
                    if (Array.isArray(body.questions)) {
                        const saved = (await db.query<{ prompt: string }>('select prompt from approval_questions where request_id=$1 order by position', [requestId])).rows;
                        assert.deepEqual(saved.map(row => row.prompt), (body.questions as { prompt: string }[]).map(entry => entry.prompt));
                    }
                } else {
                    assert.equal(result.ok, false);
                    assert.ok(typeof result.code === 'string' && cleanCodes.has(result.code), JSON.stringify(result));
                    seen.add(String(result.code));
                    // A blocked save changes nothing at all.
                    assert.deepEqual(after, before);
                }
                // Client rows are never deleted or altered (new staff versions and events may be added).
                for (const table of immutable) {
                    const byId = new Map(after[table].map(row => [row.id, row]));
                    for (const row of clientRows[table]) assert.deepEqual(byId.get(row.id), row, `${table} row changed or disappeared`);
                }
                // An answered question keeps its prompt and item link.
                for (const answer of clientRows.approval_question_answers) {
                    const was = clientRows.approval_questions.find(row => row.id === answer.question_id);
                    const now = after.approval_questions.find(row => row.id === answer.question_id);
                    assert.deepEqual(now && { prompt: now.prompt, item_id: now.item_id }, was && { prompt: was.prompt, item_id: was.item_id });
                }
            }
        } finally {
            await db.exec('rollback');
        }
    }), { seed: 20261130, numRuns: 80 });
    assert.ok(seen.has('ok') && seen.has('has_client_feedback'), [...seen].join(','));
});

test('draft questions are diffed: unanswered ones are edited in place, removed or added; answered ones are blocked', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { questions: created.map(prompt => ({ prompt })) });
    const token = hash('diff link');
    assert.equal((await send(db, requestId, token)).ok, true);
    const { rows: [item] } = await db.query<{ released_version_id: string }>('select released_version_id from approval_items where request_id=$1', [requestId]);
    const ids = (await db.query<{ id: string }>('select id from approval_questions where request_id=$1 order by position', [requestId])).rows.map(row => row.id);
    assert.equal((await submitGbp(db, token, 'answer-first', [item.released_version_id], { answers: [{ questionId: ids[0], answer: 'Yes' }] })).ok, true);
    assert.deepEqual(await call(db, 'select return_approval_to_draft($1,$2,$3) result', [owner, requestId, later]), { ok: true });
    const read = async () => (await db.query<{ id: string; prompt: string }>('select id, prompt from approval_questions where request_id=$1 order by position', [requestId])).rows;

    // Reword the two unanswered questions in place and move the answered first one to the end.
    assert.deepEqual(await editDraft(db, requestId, { questions: [{ prompt: 'Is the offer still right?' }, { prompt: 'Brand new question?' }, { prompt: created[0] }] }, later), { ok: true });
    let after = await read();
    assert.deepEqual(after.map(row => row.prompt), ['Is the offer still right?', 'Brand new question?', created[0]]);
    assert.deepEqual(after.map(row => row.id), [ids[1], ids[2], ids[0]]);
    // Drop an unanswered question.
    assert.deepEqual(await editDraft(db, requestId, { questions: [{ prompt: 'Is the offer still right?' }, { prompt: created[0] }] }, later), { ok: true });
    assert.deepEqual((await read()).map(row => row.id), [ids[1], ids[0]]);
    // Add a new one.
    assert.deepEqual(await editDraft(db, requestId, { questions: [{ prompt: 'Is the offer still right?' }, { prompt: created[0] }, { prompt: 'Another question?' }] }, later), { ok: true });
    after = await read();
    assert.deepEqual(after.map(row => row.prompt), ['Is the offer still right?', created[0], 'Another question?']);
    assert.deepEqual(after.slice(0, 2).map(row => row.id), [ids[1], ids[0]]);
    assert.ok(!after.some(row => ids.includes(row.id) && row.id === after[2].id));

    for (const questions of [
        [{ prompt: 'Is the offer still right?' }],
        [{ prompt: 'Reworded first question?' }, { prompt: 'Is the offer still right?' }],
        [{ prompt: 'Is the offer still right?' }, { prompt: 'Another question?' }, { prompt: created[0], itemPosition: 1 }],
    ]) {
        assert.deepEqual(await editDraft(db, requestId, { title: 'Should not save', questions }, later), { ok: false, code: 'has_client_feedback' });
    }
    assert.deepEqual(await read(), after);
    const { rows: [request] } = await db.query<{ title: string }>('select title from approval_requests where id=$1', [requestId]);
    assert.notEqual(request.title, 'Should not save');
});

test('removing an item without client history from a returned draft still works', async t => {
    const db = await approvalDatabase(t);
    const requestId = await createDraft(db, { items: [post('First'), { ...post('Second'), position: 2 }] });
    assert.equal((await send(db, requestId, hash('untouched link'), now)).ok, true);
    assert.deepEqual(await call(db, 'select return_approval_to_draft($1,$2,$3) result', [owner, requestId, later]), { ok: true });
    const { rows: [, second] } = await db.query<{ id: string }>('select id from approval_items where request_id=$1 order by position', [requestId]);
    assert.deepEqual(await editDraft(db, requestId, { removeItemIds: [second.id] }, later), { ok: true });
    assert.equal((await db.query('select id from approval_items where request_id=$1', [requestId])).rows.length, 1);
});

test('schema.sql mirrors migration 154', () => {
    const migration = readFileSync(new URL('../../migrations/154_approval_draft_save_keeps_client_feedback.sql', import.meta.url), 'utf8');
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    const body = migration.split('\nbegin;\n')[1].split('\ncommit;\n')[0].trim();
    assert.ok(body.includes('has_client_feedback'));
    assert.ok(schema.includes(body));
});
