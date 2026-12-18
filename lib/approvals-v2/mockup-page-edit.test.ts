import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDraft, postVersion, send } from '../test-support/approval-database';
import { currentItem, migration156, migration157, mockupDatabase } from './mockup-test-support';
import { mockupPayloadFromUploads, mockupPayloadSchema } from './mockup';
import { appendMockupPage, mockupPageComments, removeMockupPage, reorderMockupPages, retitleMockupPage, type MockupVersionRef } from './mockup-pages';
import { call, hash, now, org, owner } from './test-database';

const migration184 = readFileSync(new URL('../../migrations/184_approval_mockup_client_links.sql', import.meta.url), 'utf8');

function packet(titles: string[]) {
  const folder = `${org}/${randomUUID()}`;
  return mockupPayloadFromUploads(titles.map(title => ({ title, htmlKey: `${folder}/${randomUUID()}.html` })));
}

test('rename, reorder, append, and remove keep each comment on its page id', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  await db.exec(migration157);
  await db.exec(migration184);
  const original = packet(['Overview', 'Details']);
  assert.equal(mockupPayloadSchema.safeParse(original).success, true);
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: original }] });
  const item = await currentItem(db, requestId);
  await db.query(
    `insert into approval_comments(organization_id,request_id,item_id,version_id,author_kind,author_user_id,author_name,anchor_kind,body,mockup_page_id)
     values($1,$2,$3,$4,'staff',$5,'Reviewer','page','Keep the hero',$6)`,
    [org, requestId, item.id, item.current_version_id, owner, 'page'],
  );
  const root = (await db.query<{ id: string }>('select id from approval_comments where request_id=$1', [requestId])).rows[0].id;
  await db.query(
    `insert into approval_comments(organization_id,request_id,item_id,version_id,parent_id,author_kind,author_user_id,author_name,anchor_kind,body)
     values($1,$2,$3,$4,$5,'staff',$6,'Reviewer','page','A reply')`,
    [org, requestId, item.id, item.current_version_id, root, owner],
  );
  const token = hash('page-edit');
  assert.equal((await send(db, requestId, token)).ok, true);
  const clientNote = await call(db, 'select add_mockup_client_comment($1,$2,$3,$4,$5::jsonb,$6) result', [
    token, item.current_version_id, 'page-2', 'Move this block', JSON.stringify({ anchor_kind: 'page' }), now,
  ]);
  assert.equal(clientNote.ok, true, JSON.stringify(clientNote));

  const renamed = retitleMockupPage(original, 'page', 'Overview hub');
  const reordered = reorderMockupPages(renamed!, ['page-2', 'page']);
  const first = await postVersion(db, requestId, [{ itemId: item.id, expectedVersionId: item.current_version_id, payload: reordered }]);
  assert.equal(first.ok, true, JSON.stringify(first));
  const shared = await call(db, 'select get_approval_by_token($1,$2) result', [token, now]);
  assert.deepEqual(shared.items[0].version.payload.pages.map((page: { id: string; title: string }) => [page.id, page.title]), [
    ['page-2', 'Details'],
    ['page', 'Overview hub'],
  ]);
  const stored = await db.query<{ mockup_page_id: string | null; version_id: string; parent_id: string | null }>(
    'select mockup_page_id, version_id, parent_id from approval_comments where request_id=$1 order by created_at',
    [requestId],
  );
  assert.deepEqual(stored.rows.map(row => row.mockup_page_id).sort(), ['page', 'page-2', null].sort());
  assert.ok(stored.rows.every(row => row.version_id === item.current_version_id));

  const addedKey = `${original.htmlKey.split('/').slice(0, 2).join('/')}/${randomUUID()}.html`;
  const added = appendMockupPage(reordered!, { title: 'Contact', htmlKey: addedKey });
  const afterRename = await currentItem(db, requestId);
  const second = await postVersion(db, requestId, [{ itemId: item.id, expectedVersionId: afterRename.current_version_id, payload: added }]);
  assert.equal(second.ok, true, JSON.stringify(second));
  const trimmed = removeMockupPage(added!, 'page-2');
  const afterAppend = await currentItem(db, requestId);
  const third = await postVersion(db, requestId, [{ itemId: item.id, expectedVersionId: afterAppend.current_version_id, payload: trimmed }]);
  assert.equal(third.ok, true, JSON.stringify(third));

  const versions = await db.query<{ id: string; version_no: number; payload: MockupVersionRef['payload'] }>(
    'select id, version_no, payload from approval_item_versions where item_id=$1 order by version_no',
    [item.id],
  );
  const refs = versions.rows.map(row => ({ id: row.id, versionNo: row.version_no, payload: mockupPayloadSchema.parse(row.payload) }));
  const latest = refs[refs.length - 1];
  const live = await db.query<{ id: string; parent_id: string | null; version_id: string; mockup_page_id: string | null }>(
    'select id, parent_id, version_id, mockup_page_id from approval_comments where request_id=$1',
    [requestId],
  );
  assert.deepEqual(mockupPageComments(live.rows, refs, latest, 'page').map(row => row.mockup_page_id), ['page', null]);
  assert.equal(mockupPageComments(live.rows, refs, latest, 'page-2').length, 0);
  assert.equal(latest.payload.pages?.some(page => page.id === 'page-3' && page.title === 'Contact'), true);
  assert.equal(latest.payload.pages?.some(page => page.id === 'page-2'), false);
  assert.equal(Number((await db.query<{ count: number }>('select count(*)::int as count from approval_comments where request_id=$1 and mockup_page_id=$2', [requestId, 'page-2'])).rows[0].count), 1);
});
