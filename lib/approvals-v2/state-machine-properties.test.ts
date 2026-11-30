import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { approvalDatabase, createDraft, editDraft, postVersion, send, staleDecisions, type ApprovalDb } from '../test-support/approval-database';
import { parsePagePayload } from './page-body';
import { call, hash, now, org, owner } from './test-database';

const actions = [
    'send', 'return', 'edit', 'post', 'stage-suggestion', 'release', 'submit-approved',
    'submit-changes', 'revoke', 'extend', 'archive', 'unarchive',
] as const;
type Action = typeof actions[number];

const immutableTables = [
    'approval_item_versions', 'approval_submissions', 'approval_responses', 'approval_question_answers', 'approval_events',
] as const;
const childTables = [
    ...immutableTables, 'approval_items', 'approval_links', 'approval_questions', 'approval_comments',
    'approval_assets', 'approval_upload_reservations', 'approval_staff_reviews',
] as const;
const tables = ['approval_requests', ...childTables] as const;
type Table = typeof tables[number];
type Row = { id: string; organization_id: string; request_id: string } & Record<string, unknown>;
type Snapshot = Record<Table, Row[]>;

const snapshotSql = 'select ' + tables.map(table =>
    `(select coalesce(jsonb_agg(to_jsonb(r) order by id), '[]'::jsonb) from ${table} r) as ${table}`).join(', ');
const day = 86_400_000;
const atDay = (offset: number) => new Date(Date.parse(now) + offset * day).toISOString();

const page = parsePagePayload({
    schemaVersion: 1, pageKind: 'blog', title: 'Original draft', metaTitle: 'Search title',
    metaDescription: 'Description', slug: 'page', plannedDate: '2026-11-30', mockupAlt: 'Alt',
    body: { format: 'markdown', text: '## Start\n\nHello world.' },
});
if (!page.ok) throw new Error(page.error);
const original = { position: 1, payload: page.payload, outline: page.outline };
const companion = {
    ...original,
    position: 2,
    payload: { ...original.payload, title: 'Second page', slug: 'second-page' },
};

async function snapshot(db: ApprovalDb) {
    return (await db.query<Snapshot>(snapshotSql)).rows[0];
}

function assertState(state: Snapshot, requestId: string, at: string, previous?: Snapshot) {
    const [request] = state.approval_requests;
    assert.equal(request.id, requestId);
    assert.equal(request.organization_id, org);
    assert.ok(request.stage === 'draft' || request.stage === 'sent'); // A1
    assert.equal(request.stage === 'sent', request.sent_at !== null);
    assert.ok(state.approval_links.length <= 1); // A4
    for (const link of state.approval_links) {
        assert.match(String(link.token_hash), /^[0-9a-f]{64}$/);
        if (link.revoked_at === null && Date.parse(String(link.expires_at)) > Date.parse(at)) {
            assert.equal(request.stage, 'sent'); // A3
            assert.equal(request.archived_at, null);
        }
    }
    for (const table of childTables) {
        for (const row of state[table]) {
            assert.equal(row.request_id, requestId, table);
            assert.equal(row.organization_id, request.organization_id, table); // A12
        }
    }
    const versions = new Map(state.approval_item_versions.map(row => [row.id, row]));
    const versionNumbers = new Set(state.approval_item_versions.map(row => `${row.item_id}:${row.version_no}`));
    assert.equal(versionNumbers.size, versions.size);
    for (const item of state.approval_items) {
        assert.ok(item.current_version_id);
        if (request.stage === 'sent') assert.ok(item.released_version_id);
        for (const pointer of ['current_version_id', 'released_version_id', 'previous_released_version_id']) {
            if (item[pointer] !== null) assert.equal(versions.get(String(item[pointer]))?.item_id, item.id, pointer);
        }
    }
    // A9 / A11. These sequences do not remove draft items or run retention.
    if (previous) {
        for (const table of immutableTables) {
            const after = new Map(state[table].map(row => [row.id, row]));
            for (const row of previous[table]) assert.deepEqual(after.get(row.id), row, `${table} row changed or disappeared`);
        }
    }
    // A8: a decision lock only ever sits on a decided item.
    for (const item of state.approval_items) {
        if (item.decision_locked_at !== null) assert.notEqual(item.status, 'pending', 'locked pending item');
    }
}

async function step(db: ApprovalDb, state: Snapshot, action: Action, index: number) {
    const [request] = state.approval_requests;
    const item = state.approval_items.find(entry => entry.position === 1);
    assert.ok(item);
    const [link] = state.approval_links;
    const [question] = state.approval_questions;
    const at = atDay(index);
    const staff = (rpc: string) => call(db, `select ${rpc}($1,$2,$3) result`, [owner, request.id, at]);
    const revised = { ...original, itemId: item.id, payload: { ...original.payload, title: `Revision ${index}` }, changeNote: 'Revised copy' };

    switch (action) {
        case 'send':
            return send(db, request.id, hash(`link-${index}`), at, atDay(index + 3));
        case 'return':
            return staff('return_approval_to_draft');
        case 'edit':
            return editDraft(db, request.id, { items: [revised] }, at);
        case 'post':
            // This is the sent-stage action. Draft-only edits go through edit.
            if (request.stage !== 'sent') return;
            return postVersion(db, request.id, [revised], at);
        case 'stage-suggestion': {
            const suggestion = state.approval_comments.find(row => row.suggestion_status === 'pending');
            if (!suggestion || request.stage !== 'sent' || request.archived_at !== null) return;
            return call(db, 'select accept_approval_suggestion($1,$2,$3,null,$4,$5,$6) result', [
                owner, suggestion.id, JSON.stringify(revised.payload), at, JSON.stringify(original.outline), item.current_version_id,
            ]);
        }
        case 'release':
            return staff('release_approval_revision');
        case 'submit-approved':
        case 'submit-changes': {
            const view = await call(db, 'select get_approval_by_token($1,$2) result', [link?.token_hash ?? hash('missing-link'), at]);
            const shown = (view.items as { id: string; version: { id: string } }[] | undefined) ?? [];
            const change = action === 'submit-changes';
            const result = await call(db, 'select submit_approval($1,$2,null,$3) result', [link?.token_hash ?? hash('missing-link'), JSON.stringify({
                idempotencyKey: `client-submit-${index}`,
                requestHash: hash(`client-submit-${index}`),
                respondentName: 'Client reviewer',
                displayedVersionIds: shown.map(entry => entry.version.id),
                decisions: shown.slice(0, 1).map(entry => ({
                    itemId: entry.id, versionId: entry.version.id,
                    decision: change ? 'changes_requested' : 'approved',
                    ...(change ? { comment: 'Please revise the copy.' } : {}),
                })),
                answers: [{ questionId: question.id, answer: 'Yes' }],
                comments: change ? shown.slice(0, 1).map(entry => ({
                    itemId: entry.id, versionId: entry.version.id, anchorKind: 'page',
                    body: 'Please shorten the introduction.', suggestedText: 'Shorter introduction.',
                })) : [],
            }), at]);
            const live = link && link.revoked_at === null && Date.parse(String(link.expires_at)) > Date.parse(at);
            if (live) {
                assert.equal(view.state, 'active');
                const released = new Map(state.approval_items.map(entry => [entry.id, entry.released_version_id]));
                assert.equal(shown.length, released.size);
                for (const entry of shown) assert.equal(entry.version.id, released.get(entry.id));
                assert.equal(result.ok, true, JSON.stringify(result));
            } else {
                assert.deepEqual(shown, []);
                assert.equal(result.ok, false);
            }
            return result;
        }
        case 'revoke':
            return staff('revoke_gbp_approval_link');
        case 'extend':
            return call(db, 'select extend_gbp_approval_link($1,$2,$3,$4) result', [owner, request.id, atDay(index + 6), at]);
        case 'archive':
            return staff('archive_approval_request');
        case 'unarchive':
            return staff('unarchive_approval_request');
    }
}

test('approval RPC sequences preserve stage, live links, version ownership and immutable history', async t => {
    const db = await approvalDatabase(t);
    const succeeded = new Set<Action>();
    const exercise: Action[] = [
        'send', 'extend', 'submit-changes', 'stage-suggestion', 'release', 'post', 'submit-approved',
        'return', 'edit', 'send', 'revoke', 'archive', 'unarchive', 'submit-approved',
    ];
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(...actions), { minLength: 6, maxLength: 24 }), async sequence => {
        await db.exec('begin');
        try {
            const requestId = await createDraft(db, {
                itemType: 'page', items: [original, companion], questions: [{ prompt: 'Is the date right?' }],
            });
            let before = await snapshot(db);
            assertState(before, requestId, atDay(0));
            for (const [index, action] of sequence.entries()) {
                const result = await step(db, before, action, index);
                const after = await snapshot(db);
                // A view increments the link counter even if a subsequent submit fails.
                if (result?.ok !== true) {
                    for (const table of tables) {
                        if (table !== 'approval_links') assert.deepEqual(after[table], before[table], `${action} changed ${table}`);
                    }
                } else {
                    succeeded.add(action);
                }
                const [oldRequest] = before.approval_requests;
                const [newRequest] = after.approval_requests;
                const expectedStage = result?.ok === true && action === 'send' ? 'sent'
                    : result?.ok === true && action === 'return' ? 'draft' : oldRequest.stage;
                assert.equal(newRequest.stage, expectedStage);
                if (action === 'archive') assert.notEqual(newRequest.archived_at, null);
                else if (action === 'unarchive') assert.equal(newRequest.archived_at, null);
                else assert.equal(newRequest.archived_at, oldRequest.archived_at);
                assertState(after, requestId, atDay(index), before);
                // A8 / S1: every decided item's decision was made on copy identical to what the client is shown.
                assert.deepEqual(await staleDecisions(db, requestId), [], `${action} left a stale decision`);
                before = after;
            }
        } finally {
            await db.exec('rollback');
        }
    }), { seed: 1492026, numRuns: 20, examples: [[exercise]] });
    assert.deepEqual(succeeded, new Set(actions));
});
