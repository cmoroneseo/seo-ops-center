import assert, { AssertionError } from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { approvalDatabase, createDraft, postVersion, type ApprovalDb } from '../test-support/approval-database';
import { knownFailure } from '../test-support/known-failure';
import { call, now, owner, post } from './test-database';

async function attachmentFixture(db: ApprovalDb) {
    const requestId = await createDraft(db);
    const { rows: [item] } = await db.query<{ id: string; current_version_id: string }>(
        'select id, current_version_id from approval_items where request_id=$1', [requestId]);
    const attach = (videoPath: string) => postVersion(db, requestId, [
        { itemId: item.id, payload: post('Draft with video').payload, videoPath },
    ]);
    const versions = () => db.query<{ id: string; video_path: string | null }>(
        'select id, video_path from approval_item_versions where item_id=$1 order by version_no', [item.id]);
    return { requestId, item, attach, versions };
}

const unverifiedLink = 'https://example.test/unverified.mp4';
// Invariant A22 / S3, see the step-one invariants report (INVARIANTS.md) summarized in the PR description.
// Blocking link videos is a future separate PR. This URL is only a string in PGlite.
knownFailure('an https video without verification is rejected', {
    invariant: 'A22 / S3',
    reason: 'the version trigger requires verification for approval-assets keys only',
    matches: error => error instanceof AssertionError && error.message.split('\n', 1)[0] === 'unverified link video rejected'
        && isDeepStrictEqual(error.actual, { ok: true, paths: [null, unverifiedLink] }),
}, async t => {
    const db = await approvalDatabase(t);
    const { item, attach, versions } = await attachmentFixture(db);
    const result = await attach(unverifiedLink);
    const { rows } = await versions();
    assert.deepEqual({ ok: result.ok, paths: rows.map(row => row.video_path) },
        { ok: false, paths: [null] }, 'unverified link video rejected');
    assert.equal(typeof result.code, 'string');
    assert.deepEqual(rows, [{ id: item.current_version_id, video_path: null }]);
});

test('a reserved approval-assets video requires verification before attachment', async t => {
    const db = await approvalDatabase(t);
    const { requestId, item, attach, versions } = await attachmentFixture(db);
    const asset = await call(db, "select reserve_approval_asset($1,$2,$3,'video','video/mp4',100) result", [owner, requestId, item.id]);
    assert.equal(asset.ok, true);
    assert.equal(typeof asset.objectKey, 'string');
    const key = String(asset.objectKey);
    assert.ok(key.startsWith('approval-assets/'));
    const verification = () => db.query('select video_verified_at from approval_assets where id=$1', [asset.assetId]);
    assert.deepEqual((await verification()).rows, [{ video_verified_at: null }]);
    assert.deepEqual(await attach(key), { ok: false, code: 'invalid_request' });
    assert.deepEqual((await versions()).rows, [{ id: item.current_version_id, video_path: null }]);

    await db.query('update approval_assets set video_verified_at=$1 where id=$2', [now, asset.assetId]);
    assert.equal((await attach(key)).ok, true);
    assert.equal((await versions()).rows[1]?.video_path, key);
});
