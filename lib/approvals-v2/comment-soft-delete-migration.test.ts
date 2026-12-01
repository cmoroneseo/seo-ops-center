import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDraft, send, type ApprovalDb } from '../test-support/approval-database';
import { currentItem, migration156, migration157, mockupDatabase, mockupPayload } from './mockup-test-support';
import { call, hash, later, member, now, org, owner, viewer } from './test-database';

const pin = { anchor_kind: 'pin', pin_target: 'design', mockup_viewport: 'desktop', mockup_x_pct: 10, mockup_y_pct: 20 };
const general = { anchor_kind: 'page' };
const pageItem = { position: 1, photoPath: 'https://example.test/page.png',
  outline: [{ sectionId: '_intro', slug: '', level: 0, title: '', hash: hash('section'),
    blocks: [{ blockId: 'b_1', kind: 'paragraph', hash: hash('block'), len: 12 }] }],
  payload: { schemaVersion: 1, pageKind: 'city', title: 'Page', metaTitle: 'Page', metaDescription: 'Page copy', slug: 'example-page',
    body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Example copy' }] }] } } };

async function insertComment(db: ApprovalDb, request: string, data: Record<string, unknown>) {
  const item = await currentItem(db, request);
  const row = { organization_id: org, request_id: request, item_id: item.id, version_id: item.current_version_id,
    author_kind: 'staff', author_user_id: owner, author_name: 'Reviewer', body: 'Feedback', ...data };
  const entries = Object.entries(row);
  return (await db.query<{ id: string }>('insert into approval_comments (' + entries.map(([column]) => column).join(',')
    + ') values (' + entries.map((_, i) => '$' + (i + 1)).join(',') + ') returning id', entries.map(([, value]) => value))).rows[0].id;
}

async function setup(t: test.TestContext) {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  await db.exec(migration157);
  return db;
}
const remove = (db: ApprovalDb, actor: string, id: string, at = now) =>
  call(db, 'select delete_approval_comment($1,$2,$3) result', [actor, id, at]);
const row = (db: ApprovalDb, id: string) =>
  db.query<{ deleted_at: string | null; deleted_by: string | null; body: string }>('select deleted_at, deleted_by, body from approval_comments where id=$1', [id]).then(r => r.rows[0]);

test('157 lets only the staff author soft-delete, once, with one event', async t => {
  const db = await setup(t);
  const request = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const mine = await insertComment(db, request, pin);
  const theirs = await insertComment(db, request, { ...pin, author_user_id: member });
  assert.deepEqual(await remove(db, member, mine), { ok: false, code: 'forbidden' });
  assert.deepEqual(await remove(db, viewer, mine), { ok: false, code: 'forbidden' });
  assert.deepEqual(await remove(db, owner, theirs), { ok: false, code: 'forbidden' });
  assert.deepEqual(await remove(db, owner, '00000000-0000-4000-8000-000000000000'), { ok: false, code: 'not_found' });
  assert.equal((await row(db, mine)).deleted_at, null);
  assert.deepEqual(await remove(db, owner, mine), { ok: true });
  assert.deepEqual(await remove(db, owner, mine, later), { ok: true, alreadyDeleted: true });
  const deleted = await row(db, mine);
  assert.equal(deleted.deleted_by, owner);
  assert.equal(new Date(deleted.deleted_at!).toISOString(), now);
  assert.equal(deleted.body, 'Feedback', 'the row is kept for history');
  const events = await db.query<{ kind: string; detail: { commentId: string } }>("select kind, detail from approval_events where kind='comment_deleted'");
  assert.deepEqual(events.rows, [{ kind: 'comment_deleted', detail: { commentId: mine } }]);
  assert.equal((await row(db, theirs)).deleted_at, null);
});

test('157 never deletes client comments and keeps blocking hard deletes and other edits', async t => {
  const db = await setup(t);
  const gbp = await createDraft(db);
  assert.equal((await send(db, gbp, hash('gbp-157'))).ok, true);
  const clientComment = await insertComment(db, gbp, { ...general, author_kind: 'client', author_user_id: null, body: 'Client note' });
  const clientWithOwnerId = await insertComment(db, gbp, { ...general, author_kind: 'client', author_user_id: owner, body: 'Client note 2' });
  assert.deepEqual(await remove(db, owner, clientComment), { ok: false, code: 'forbidden' });
  assert.deepEqual(await remove(db, owner, clientWithOwnerId), { ok: false, code: 'forbidden' });
  await assert.rejects(db.query('update approval_comments set deleted_at=now(), deleted_by=$2 where id=$1', [clientWithOwnerId, owner]), { code: '42501' });

  const request = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const root = await insertComment(db, request, pin);
  await assert.rejects(db.query('delete from approval_comments where id=$1', [root]), { code: '42501' });
  await assert.rejects(db.query('update approval_comments set deleted_at=now(), deleted_by=$2 where id=$1', [root, member]), { code: '42501' });
  await assert.rejects(db.query('update approval_comments set deleted_at=now() where id=$1', [root]), /deleted_pair|42501|only the author/);
  await assert.rejects(db.query("update approval_comments set deleted_at=now(), deleted_by=$2, body='Changed' where id=$1", [root, owner]), { code: '42501' });
  await assert.rejects(insertComment(db, request, { ...pin, deleted_at: now, deleted_by: owner }), { code: '42501' });
  assert.deepEqual(await remove(db, owner, root), { ok: true });
  for (const sql of [
    'update approval_comments set deleted_at=null, deleted_by=null where id=$1',
    'update approval_comments set resolved_at=now(), resolved_by=deleted_by where id=$1',
    "update approval_comments set body='Changed' where id=$1",
    'delete from approval_comments where id=$1',
  ]) await assert.rejects(db.query(sql, [root]), { code: '42501' }, sql);
  assert.equal((await call(db, 'select resolve_approval_comment($1,$2,null,$3) result', [owner, root, now]).catch(e => e.code)), '42501');
  await assert.rejects(insertComment(db, request, { ...general, parent_id: root, body: 'Late reply' }), /deleted comment/);
});

test('157 deletes mockup replies, blocks archived requests, and is service-only', async t => {
  const db = await setup(t);
  const request = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const root = await insertComment(db, request, pin);
  const reply = await insertComment(db, request, { ...general, parent_id: root, body: 'My reply' });
  assert.deepEqual(await remove(db, owner, reply), { ok: true });
  assert.deepEqual(await remove(db, owner, root), { ok: true });
  const other = await insertComment(db, request, pin);
  assert.equal((await call(db, 'select archive_approval_request($1,$2,$3) result', [owner, request, now])).ok, true);
  assert.deepEqual(await remove(db, owner, other), { ok: false, code: 'archived' });
  const permissions = await db.query("select prosecdef,proconfig,has_function_privilege('anon',oid,'execute') anon, has_function_privilege('authenticated',oid,'execute') authenticated, has_function_privilege('service_role',oid,'execute') service from pg_proc where oid='delete_approval_comment(uuid,uuid,timestamptz)'::regprocedure");
  assert.deepEqual(permissions.rows[0], { prosecdef: true, proconfig: ['search_path=pg_catalog, public'], anon: false, authenticated: false, service: true });
  await db.exec("set role authenticated; set test.org='" + org + "'");
  await assert.rejects(db.query('update approval_comments set deleted_at=now(), deleted_by=$2 where id=$1', [other, owner]), { code: '42501' });
  await db.exec('reset role');
});

test('157 hides deleted comments and their counts from client projections', async t => {
  const db = await setup(t);
  const page = await createDraft(db, { itemType: 'page', items: [pageItem] });
  const item = await currentItem(db, page);
  const kept = await insertComment(db, page, { anchor_kind: 'pin', pin_target: 'mockup', target_hash: hash(pageItem.photoPath), body: 'Kept' });
  const gone = await insertComment(db, page, { anchor_kind: 'pin', pin_target: 'mockup', target_hash: hash(pageItem.photoPath), body: 'Gone' });
  await insertComment(db, page, { ...general, parent_id: gone, author_user_id: member, body: 'Reply under gone' });
  const keptReply = await insertComment(db, page, { ...general, parent_id: kept, body: 'Staff reply' });
  const token = hash('page-157');
  assert.equal((await send(db, page, token)).ok, true);
  const view = async () => ({
    list: await call(db, 'select get_approval_by_token($1,$2) result', [token, now]),
    item: await call(db, 'select get_approval_item_by_token($1,$2,$3) result', [token, item.id, now]),
  });
  const before = await view();
  assert.equal(before.list.items[0].commentCount, 4);
  assert.equal(before.item.comments.length, 4);
  assert.deepEqual(await remove(db, owner, gone), { ok: true });
  assert.deepEqual(await remove(db, owner, keptReply), { ok: true });
  const after = await view();
  assert.equal(after.list.items[0].commentCount, 2);
  assert.deepEqual(after.item.comments.map((c: { body: string }) => c.body), ['Kept']);
  assert.doesNotMatch(JSON.stringify(after), /Gone|Staff reply|Reply under gone|deleted_at|deleted_by/);
});

test('157 is mirrored in the full schema', () => {
  assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').endsWith(migration157));
});
