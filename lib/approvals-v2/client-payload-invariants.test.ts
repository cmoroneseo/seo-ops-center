import assert, { AssertionError } from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { projectPublicReview } from '../gbp-approvals/public-view';
import { scottColeSnapshot } from '../reports/client-fixture';
import { clientReportFromSnapshot } from '../reports/render-model';
import { clientSafeDescription } from '../reports/roadmap';
import { approvalDatabase, createDraft, postVersion, send, type ApprovalDb } from '../test-support/approval-database';
import { knownFailure } from '../test-support/known-failure';
import { parsePagePayload } from './page-body';
import { call, hash, later, now, org, owner, post } from './test-database';

const internalMarker = 'private-source-data-3-hours';
const targetKeyword = 'private-page-target-keyword';
const staffNote = 'Staff budget of 2.5h, private review note';
const sourceRef = { hours: 3, elapsedSeconds: 9000, minutes: 150, taskId: internalMarker, ownerId: owner };
const copy = 'Public copy mentioning 3 hours, 2.5h, 2 hrs and 90 minutes.';
const changeNote = 'Copy revised from 3 hours to 90 minutes.';
const privateKey = /hour|elapsed|minutes|time_?log|budget|owner|created_?by|bot_?key|assignee|task|target_?keyword|source_?ref|organization_?id|staff_?review|internal_?feedback|token_?hash/i;

function assertNoPrivateKeys(value: unknown, path = '$'): void {
    if (Array.isArray(value)) {
        value.forEach((entry, index) => assertNoPrivateKeys(entry, `${path}[${index}]`));
    } else if (value !== null && typeof value === 'object') {
        for (const [key, entry] of Object.entries(value)) {
            assert.doesNotMatch(key, privateKey, `${path}.${key}`);
            assertNoPrivateKeys(entry, `${path}.${key}`);
        }
    }
}

function assertPublicFields(value: unknown, allowed: readonly string[]) {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    assert.deepEqual(Object.keys(value).sort(), [...allowed].sort());
}

const publicReviewKeys = ['ok', 'state', 'title', 'clientName', 'dueAt', 'round', 'expiresAt', 'items', 'questions', 'summary'];
const gbpPayloadKeys = ['schemaVersion', 'postType', 'title', 'body', 'offerStart', 'offerEnd', 'scheduledDate', 'ctaUrl', 'ctaLabel', 'terms'];
const pagePayloadKeys = ['schemaVersion', 'pageKind', 'title', 'metaTitle', 'metaDescription', 'slug', 'plannedDate', 'mockupAlt'];
type Item = { version: { id: string; changeNote: string; payload: Record<string, unknown>; previous: { payload: unknown } } };
const itemFrom = (view: Record<string, unknown>) => {
    assert.equal(view.state, 'active');
    const items = view.items as Item[];
    assert.equal(items.length, 1);
    return items[0];
};

function itemId(db: ApprovalDb, requestId: string) {
    return db.query<{ id: string; current_version_id: string }>(
        'select id, current_version_id from approval_items where request_id=$1', [requestId]);
}

function assertStaffDataStaysPrivate(view: unknown) {
    assertNoPrivateKeys(view);
    const json = JSON.stringify(view);
    for (const marker of [internalMarker, targetKeyword, staffNote]) assert.equal(json.includes(marker), false, marker);
}

test('GBP token RPCs and the public projection expose copy and omit staff and time fields', async t => {
    const db = await approvalDatabase(t);
    const token = hash('GBP public review');
    const gbp = post('Original GBP draft');
    const requestId = await createDraft(db, { items: [{
        ...gbp, sourceRef, payload: { ...gbp.payload, body: copy, targetKeyword, hours: 3 },
    }] });
    const { rows: [item] } = await itemId(db, requestId);
    assert.equal((await call(db, 'select record_approval_staff_review($1,$2,$3,$4,$5,$6,$7) result',
        [owner, requestId, item.id, item.current_version_id, 'approved', staffNote, []])).ok, true);
    assert.deepEqual((await db.query('select source_ref from approval_item_versions where id=$1', [item.current_version_id])).rows,
        [{ source_ref: sourceRef }]);

    assert.equal((await send(db, requestId, token)).ok, true);
    assert.equal((await postVersion(db, requestId, [{
        ...gbp, itemId: item.id, sourceRef, changeNote, payload: { ...gbp.payload, title: 'Revised GBP', body: copy, targetKeyword },
    }], later)).ok, true);

    // dueAt, expiresAt and scheduledDate are public review and publishing
    // dates. changeNote is authored copy. Neither exposes a time-log field.
    for (const rpc of ['get_gbp_approval_by_token', 'get_approval_by_token']) {
        const view = await call(db, `select ${rpc}($1,$2) result`, [token, later]);
        assertPublicFields(view, rpc === 'get_approval_by_token' ? [...publicReviewKeys, 'itemType'] : publicReviewKeys);
        const clientItem = itemFrom(view);
        assertPublicFields(clientItem.version.payload, gbpPayloadKeys);
        assertPublicFields(clientItem.version.previous.payload, gbpPayloadKeys);
        assert.equal(clientItem.version.payload.body, copy);
        assert.equal(clientItem.version.changeNote, changeNote);
        assertStaffDataStaysPrivate(view);

        const projected = projectPublicReview(view, path => path);
        assert.ok('posts' in projected);
        assert.equal(projected.posts.length, 1);
        assert.equal(projected.posts[0].body, copy);
        assert.equal(projected.posts[0].changeNote, changeNote);
        assertStaffDataStaysPrivate(projected);
    }
});

test('the page token RPC omits the target keyword and staff data from current and previous versions', async t => {
    const db = await approvalDatabase(t);
    // The page loader uses get_approval_by_token, which applies the page filter
    // after calling the shared GBP RPC to assemble the released review.
    const token = hash('page public review');
    const page = parsePagePayload({
        schemaVersion: 1, pageKind: 'blog', title: 'Original page', metaTitle: 'Page SEO title',
        metaDescription: copy, slug: 'page', plannedDate: '2026-11-30', mockupAlt: 'Alt',
        body: { format: 'markdown', text: '## Start\n\nClient copy.' }, targetKeyword,
    });
    assert.ok(page.ok);
    const entry = { position: 1, payload: page.payload, outline: page.outline, sourceRef };
    const requestId = await createDraft(db, { itemType: 'page', items: [entry] });
    const { rows: [item] } = await itemId(db, requestId);
    assert.equal((await send(db, requestId, token)).ok, true);
    assert.equal((await postVersion(db, requestId, [{
        ...entry, itemId: item.id, payload: { ...entry.payload, title: 'Revised page' }, changeNote,
    }], later)).ok, true);
    assert.deepEqual((await db.query(`select payload->>'targetKeyword' keyword, source_ref
        from approval_item_versions where item_id=$1 order by version_no`, [item.id])).rows,
    [{ keyword: targetKeyword, source_ref: sourceRef }, { keyword: targetKeyword, source_ref: sourceRef }]);

    const view = await call(db, 'select get_approval_by_token($1,$2) result', [token, later]);
    assert.equal(view.itemType, 'page');
    assertPublicFields(view, [...publicReviewKeys, 'itemType']);
    const { version } = itemFrom(view);
    assertPublicFields(version.payload, pagePayloadKeys);
    assertPublicFields(version.previous.payload, pagePayloadKeys);
    assert.equal(version.payload.title, 'Revised page');
    assert.equal(version.payload.metaDescription, copy);
    assert.equal(version.changeNote, changeNote);
    assertStaffDataStaysPrivate(view);

    const details = await call(db, 'select get_approval_item_by_token($1,$2,$3) result', [token, item.id, later]);
    assert.equal(details.ok, true);
    const detailVersion = details.version as Item['version'];
    assert.equal(detailVersion.id, version.id);
    assertPublicFields(detailVersion.payload, [...pagePayloadKeys, 'body']);
    assertStaffDataStaysPrivate(details);
});

test('an internal review link exposes GBP draft copy without time fields or staff metadata', async t => {
    const db = await approvalDatabase(t);
    const token = hash('internal GBP review');
    const gbp = post('Internal GBP draft');
    const requestId = await createDraft(db, { items: [{ ...gbp, sourceRef }] });
    const { rows: [item] } = await itemId(db, requestId);
    assert.equal((await postVersion(db, requestId, [{
        ...gbp, itemId: item.id, sourceRef, changeNote, payload: { ...gbp.payload, body: copy, targetKeyword },
    }])).ok, true);
    assert.equal((await call(db, 'select issue_approval_internal_link($1,null,$2,null,$3,7,null,$4,$5) result',
        [owner, requestId, token, org, now])).ok, true);
    const view = await call(db, 'select get_approval_internal_review($1,$2) result', [token, now]);
    assert.equal(view.ok, true);
    assertPublicFields(view, ['ok', 'clientName', 'batches']);
    const batches = view.batches as { requestId: string; posts: { body: string; itemId: string }[] }[];
    assert.equal(batches.length, 1);
    assert.equal(batches[0].requestId, requestId);
    assert.equal(batches[0].posts.length, 1);
    const [entry] = batches[0].posts;
    assert.equal(entry.itemId, item.id);
    assert.equal(entry.body, copy);
    // requestId and itemId scope this review, and feedback belongs to this
    // internal link. The public review does not expose internal feedback.
    assertPublicFields(entry, ['itemId', 'versionId', 'position', 'title', 'body', 'postType', 'scheduledDate',
        'offerStart', 'offerEnd', 'terms', 'ctaUrl', 'ctaLabel', 'photoPath', 'photoPaths', 'videoPath', 'videoPosterPath', 'feedback']);
    assertStaffDataStaysPrivate(view);
});

const options = { seed: 192026, numRuns: 80 };
const amount = fc.tuple(fc.integer({ min: 1, max: 200 }), fc.option(fc.integer({ min: 1, max: 99 }), { nil: undefined }))
    .map(([whole, fraction]) => fraction === undefined ? String(whole) : `${whole}.${fraction}`);

test('client roadmap descriptions reject integer and decimal hour estimates', () => {
    fc.assert(fc.property(amount, fc.constantFrom('hour', 'hours', 'HR', 'hrs'), (value, unit) => {
        // The compact one-letter form is supported. The spaced form has its own regression test below.
        for (const estimate of [`${value} ${unit}`, `${value}${unit}`, `${value}h`]) {
            assert.equal(clientSafeDescription(`Expected effort: ${estimate} to revise the landing page.`), null);
        }
        assert.equal(clientSafeDescription(`Published ${value} pages.`), `Published ${value} pages.`);
    }), options);
});

// Invariant A19, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
const spacedHourDescription = 'Expected effort: 2.5 h to revise the landing page.';
knownFailure('client roadmap descriptions reject a spaced single-letter hour estimate', {
    invariant: 'A19',
    reason: 'clientSafeDescription returns a description containing "2.5 h" unchanged',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'spaced hour estimate rejected'
        && error.actual === spacedHourDescription && error.expected === null,
}, () => {
    assert.equal(clientSafeDescription(spacedHourDescription), null, 'spaced hour estimate rejected');
});

function renderedWork(estimate: string) {
    const snapshot = scottColeSnapshot();
    snapshot.ledgerRows = [{
        title: 'Service page', publishedUrl: 'https://example.test/service', shippedOn: '2026-09-12',
        verdict: `Published after ${estimate} of editing.`, detail: 'Live on the site.',
    }];
    const model = clientReportFromSnapshot(snapshot);
    assert.ok(model);
    const block = model.detail.find(candidate => candidate.kind === 'work_completed');
    assert.ok(block);
    const json = JSON.stringify(block);
    assert.ok(json.includes('Live on the site.'), 'the ledger work is visible');
    return json;
}

test('client reports scrub spelled-out hour estimates from rendered work', () => {
    fc.assert(fc.property(amount, fc.constantFrom('hour', 'Hours'), (value, unit) => {
        const estimate = `${value} ${unit}`;
        assert.equal(renderedWork(estimate).includes(estimate), false);
    }), options);
});

for (const estimate of ['2h', '2 hrs', '90 minutes']) {
    // Invariant A19, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
    knownFailure(`client reports scrub "${estimate}" from rendered work`, {
        invariant: 'A19',
        reason: `clientReportFromSnapshot retains "${estimate}" in the work-completed block`,
        matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'time estimate removed'
            && error.actual === true && error.expected === false,
    }, () => {
        assert.equal(renderedWork(estimate).includes(estimate), false, 'time estimate removed');
    });
}
