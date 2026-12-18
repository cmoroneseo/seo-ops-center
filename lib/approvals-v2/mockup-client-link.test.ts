import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDraft, postVersion, send } from '../test-support/approval-database';
import { currentItem, migration156, migration157, mockupDatabase, mockupPayload } from './mockup-test-support';
import { mockupPayloadFromUploads, mockupPayloadSchema } from './mockup';
import { call, client, expiry, hash, now, org, owner } from './test-database';

const migration184 = readFileSync(new URL('../../migrations/184_approval_mockup_client_links.sql', import.meta.url), 'utf8');

function pages(titles: string[]) {
  const folder = `${org}/${randomUUID()}`;
  const keys = titles.map(title => ({ title, htmlKey: `${folder}/${randomUUID()}.html` }));
  return mockupPayloadFromUploads(keys);
}

async function apply(db: Awaited<ReturnType<typeof mockupDatabase>>) {
  await db.exec(migration156);
  await db.exec(migration157);
  await db.exec(migration184);
}

test('several pages share one client link without exposing files or staff notes', async t => {
  const db = await mockupDatabase(t);
  await apply(db);
  assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').includes(migration184));
  const payload = pages(['Overview', 'Details', 'Locations']);
  assert.equal(mockupPayloadSchema.safeParse(payload).success, true);
  assert.equal(mockupPayloadSchema.safeParse({ ...payload, pages: payload.pages?.slice(1) }).success, false);
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload }] });
  const item = await currentItem(db, requestId);
  const token = hash('multi-page-client');
  await assert.rejects(db.query(
    `insert into approval_comments(organization_id,request_id,item_id,version_id,author_kind,author_name,anchor_kind,body,mockup_page_id)
     values($1,$2,$3,$4,'client','Client','page','Too early','page')`,
    [org, requestId, item.id, item.current_version_id],
  ), /not released|invalid/);
  assert.equal((await send(db, requestId, token)).ok, true);
  const view = await call(db, 'select get_approval_by_token($1,$2) result', [token, now]);
  assert.equal(view.state, 'active');
  assert.equal(view.itemType, 'mockup');
  assert.deepEqual(view.items[0].version.payload.pages.map((page: { title: string }) => page.title), ['Overview', 'Details', 'Locations']);
  const secret = JSON.stringify(view);
  for (const key of [payload.htmlKey, ...payload.pages!.map(page => page.htmlKey)]) assert.equal(secret.includes(key), false);
  assert.doesNotMatch(secret, /htmlKey|desktopPngKey|mobilePngKey|docUrl/);
  assert.equal((await call(db, 'select get_approval_item_by_token($1,$2,$3) result', [token, item.id, now])).code, 'out_of_scope');

  const pin = await call(db, 'select add_mockup_client_comment($1,$2,$3,$4,$5::jsonb,$6) result', [
    token, item.current_version_id, 'page-2', 'Move this headline',
    JSON.stringify({ anchor_kind: 'pin', pin_target: 'design', mockup_viewport: 'mobile', mockup_x_pct: 12.5, mockup_y_pct: 40 }),
    now,
  ]);
  assert.equal(pin.ok, true, JSON.stringify(pin));
  const quote = 'Selected line';
  const highlight = await call(db, 'select add_mockup_client_comment($1,$2,$3,$4,$5::jsonb,$6) result', [
    token, item.current_version_id, 'page', 'Please rephrase this',
    JSON.stringify({
      anchor_kind: 'highlight', mockup_viewport: 'desktop', range_start: 0, range_end: quote.length,
      quote, quote_hash: hash(quote), quote_prefix: '', quote_suffix: '',
    }),
    now,
  ]);
  assert.equal(highlight.ok, true, JSON.stringify(highlight));
  assert.equal((await call(db, 'select add_mockup_client_comment($1,$2,$3,$4,$5::jsonb,$6) result', [
    token, item.current_version_id, 'missing', 'Nope', JSON.stringify({ anchor_kind: 'page' }), now,
  ])).code, 'invalid_request');
  const stored = await db.query<{ mockup_page_id: string; author_kind: string; anchor_kind: string }>(
    'select mockup_page_id, author_kind, anchor_kind from approval_comments where request_id=$1 order by created_at',
    [requestId],
  );
  assert.deepEqual(stored.rows, [
    { mockup_page_id: 'page-2', author_kind: 'client', anchor_kind: 'pin' },
    { mockup_page_id: 'page', author_kind: 'client', anchor_kind: 'highlight' },
  ]);

  const approved = await call(db, 'select submit_approval($1,$2,null,$3) result', [token, JSON.stringify({
    idempotencyKey: 'mockup-approve', requestHash: hash('mockup-approve'), respondentName: 'Casey Client',
    displayedVersionIds: [item.current_version_id],
    decisions: [{ itemId: item.id, versionId: item.current_version_id, decision: 'approved' }],
    answers: [],
  }), now]);
  assert.equal(approved.ok, true, JSON.stringify(approved));
  assert.equal((await db.query('select status from approval_items where id=$1', [item.id])).rows[0].status, 'approved');
  assert.equal((await call(db, 'select extend_gbp_approval_link($1,$2,null,$3) result', [owner, requestId, now])).ok, true);

  const singleId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const single = await currentItem(db, singleId);
  const singleToken = hash('single-page-client');
  assert.equal((await send(db, singleId, singleToken)).ok, true);
  const singleView = await call(db, 'select get_approval_by_token($1,$2) result', [singleToken, now]);
  assert.deepEqual(singleView.items[0].version.payload.pages, [{ id: 'page', title: 'Design' }]);
  const changes = await call(db, 'select submit_approval($1,$2,null,$3) result', [singleToken, JSON.stringify({
    idempotencyKey: 'mockup-changes', requestHash: hash('mockup-changes'), respondentName: 'Casey Client',
    displayedVersionIds: [single.current_version_id],
    decisions: [{ itemId: single.id, versionId: single.current_version_id, decision: 'changes_requested', comment: 'Shorter headline' }],
    answers: [],
  }), now]);
  assert.equal(changes.ok, true, JSON.stringify(changes));
  const replacement = mockupPayload();
  assert.equal((await postVersion(db, singleId, [{ itemId: single.id, payload: replacement }])).ok, true);
  const revised = await db.query<{ status: string; released: string; current: string }>(
    'select status, released_version_id as released, current_version_id as current from approval_items where id=$1',
    [single.id],
  );
  assert.equal(revised.rows[0].status, 'pending');
  assert.equal(revised.rows[0].released, revised.rows[0].current);

  await assert.rejects(db.query(`insert into approval_internal_links(organization_id,client_id,request_id,scope,token_hash,created_by,created_at,expires_at)
    values($1,$2,$3,'request',$4,$5,$6::timestamptz,$7::timestamptz)`,
  [org, client, requestId, hash('internal-mockup'), owner, now, expiry]), /internal review links/);
  assert.equal((await call(db, 'select revoke_gbp_approval_link($1,$2,$3) result', [owner, requestId, now])).ok, true);
  const revoked = await call(db, 'select get_approval_by_token($1,$2) result', [token, now]);
  assert.equal(revoked.state, 'revoked');
  assert.equal(JSON.stringify(revoked).includes(payload.htmlKey), false);
});

test('a one-file upload stays a single page and a multi-file upload numbers pages', () => {
  const one = mockupPayloadFromUploads([{ title: 'Home', htmlKey: mockupPayload().htmlKey }]);
  assert.equal(one.pages, undefined);
  const many = pages(['Home', 'About']);
  assert.deepEqual(many.pages?.map(page => page.id), ['page', 'page-2']);
});
