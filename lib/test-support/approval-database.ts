import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { call, client, database, expiry, hash, now, org, owner, post, task } from '../approvals-v2/test-database';

const migrations = [
    '144_approval_internal_review_links.sql',
    '145_gbp_approval_multi_photo.sql',
    '146_gbp_comment_only_notifications.sql',
    '147_approval_staff_reviews.sql',
    '148_approval_return_to_draft.sql',
    '149_gbp_approval_video.sql',
    '153_approval_release_resets_changed_items.sql',
    '154_approval_draft_save_keeps_client_feedback.sql',
];

export type ApprovalDb = Awaited<ReturnType<typeof database>>;

export async function approvalDatabase(t: TestContext) {
    const db = await database();
    t.after(() => db.close());
    await db.exec('alter table public.users add column full_name text; alter table public.bot_api_keys add column revoked_at timestamptz');
    for (const filename of migrations) {
        await db.exec(readFileSync(new URL(`../../migrations/${filename}`, import.meta.url), 'utf8'));
    }
    return db;
}

interface DraftFixture {
    itemType?: 'gbp_post' | 'page' | 'mockup';
    items?: readonly object[];
    questions?: readonly { prompt: string }[];
}

export async function createDraft(db: ApprovalDb, {
    itemType = 'gbp_post',
    items = [post('Original draft')],
    questions = [],
}: DraftFixture = {}) {
    const result = await call(db, 'select create_approval_request($1,$2,$3,$4,$5,$6,null,$7,$8) result',
        [owner, org, client, task, itemType, 'Review', JSON.stringify(questions), JSON.stringify(items)]);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(typeof result.requestId === 'string');
    return result.requestId;
}

export function send(db: ApprovalDb, requestId: string, token: string, at = now, expires = expiry) {
    return call(db, 'select send_approval_request($1,$2,$3,$4,$5) result', [owner, requestId, token, expires, at]);
}

export function editDraft(db: ApprovalDb, requestId: string, patch: object, at = now) {
    return call(db, 'select update_approval_draft($1,$2,$3,$4) result', [owner, requestId, JSON.stringify(patch), at]);
}

export function postVersion(db: ApprovalDb, requestId: string, items: object[], at = now) {
    return call(db, 'select post_approval_version($1,$2,$3,$4) result', [owner, requestId, JSON.stringify(items), at]);
}

export function submitGbp(db: ApprovalDb, token: string, key: string, versions: string[], options: {
    decisions?: { itemId: string; versionId: string; decision: 'approved' | 'changes_requested'; comment?: string }[];
    answers?: { questionId: string; answer: string }[];
} = {}, at = now) {
    return call(db, 'select submit_gbp_approval($1,$2,null,$3) result', [token, JSON.stringify({
        idempotencyKey: key,
        requestHash: hash(key),
        respondentName: 'Client reviewer',
        displayedVersionIds: versions,
        decisions: options.decisions ?? [],
        answers: options.answers ?? [],
    }), at]);
}

/**
 * Invariant A8: ids of items whose decided status is not backed by a client decision
 * (same decision) on a version that looks identical to the one the client is shown.
 */
export async function staleDecisions(db: ApprovalDb, requestId: string) {
    const { rows } = await db.query<{ id: string }>(`select i.id from approval_items i
        join approval_item_versions shown on shown.id=i.released_version_id
        where i.request_id=$1 and i.status<>'pending' and not exists (
            select 1 from approval_responses response
            join approval_item_versions decided on decided.id=response.version_id
            where response.item_id=i.id and response.decision=i.status
              and public.approval_visible_with_media(i.item_type,decided.payload,decided.photo_path,decided.photo_paths,decided.video_path,decided.video_poster_path)
                = public.approval_visible_with_media(i.item_type,shown.payload,shown.photo_path,shown.photo_paths,shown.video_path,shown.video_poster_path))`, [requestId]);
    return rows.map(row => row.id);
}
