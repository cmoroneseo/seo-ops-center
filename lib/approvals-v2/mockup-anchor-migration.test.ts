import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createDraft, postVersion, send, type ApprovalDb } from '../test-support/approval-database';
import { currentItem, migration156, mockupDatabase, mockupPayload } from './mockup-test-support';
import { assignee, call, client, expiry, hash, member, now, org, otherOrg, owner, viewer } from './test-database';

const pageItem = { position: 1, photoPath: 'https://example.test/page.png',
  outline: [{ sectionId: '_intro', slug: '', level: 0, title: '', hash: hash('section'),
    blocks: [{ blockId: 'b_1', kind: 'paragraph', hash: hash('block'), len: 12 }] }],
  payload: {
  schemaVersion: 1, pageKind: 'city', title: 'Page', metaTitle: 'Page', metaDescription: 'Page copy',
  slug: 'example-page', body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Example copy' }] }] },
} };
const pin = { anchor_kind: 'pin', pin_target: 'design', mockup_viewport: 'mobile', mockup_x_pct: 31.234567, mockup_y_pct: 100, mockup_selector: '#hero > div:nth-of-type(2)' };
const highlight = { anchor_kind: 'highlight', range_start: 5, range_end: 7, quote: '😀x', quote_hash: hash('😀x'), quote_prefix: 'Hello', quote_suffix: ' following' };
const general = { anchor_kind: 'page' };

async function insertComment(db: ApprovalDb, request: string, data: Record<string, unknown>, target?: { id: string; current_version_id: string }) {
  const item = target ?? await currentItem(db, request);
  const row = {
    organization_id: org, request_id: request, item_id: item.id, version_id: item.current_version_id,
    author_kind: 'staff', author_user_id: owner, author_name: 'Reviewer', body: 'Mockup feedback', ...data,
  };
  const entries = Object.entries(row);
  return (await db.query<{ id: string }>(
    'insert into approval_comments (' + entries.map(([column]) => column).join(',') + ') values ('
    + entries.map((_, i) => '$' + (i + 1)).join(',') + ') returning id',
    entries.map(([, value]) => value),
  )).rows[0].id;
}

test('156 accepts versioned pins, Unicode highlights, general threads and same-version staff replies', async t => {
  const db = await mockupDatabase(t);
  const request = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const legacy = await insertComment(db, request, general);
  const before = await db.query("select count(*)::int as count from notifications where type='approval_comment'");
  await db.exec(migration156);
  const pinId = await insertComment(db, request, pin);
  const highlightId = await insertComment(db, request, highlight);
  await insertComment(db, request, { ...general, parent_id: pinId, body: 'A reply' });
  const { rows } = await db.query('select id, pin_target, mockup_viewport, mockup_x_pct::text, quote from approval_comments where request_id=$1 order by created_at', [request]);
  assert.deepEqual(rows.slice(0, 3), [
    { id: legacy, pin_target: null, mockup_viewport: null, mockup_x_pct: null, quote: null },
    { id: pinId, pin_target: 'design', mockup_viewport: 'mobile', mockup_x_pct: '31.234567', quote: null },
    { id: highlightId, pin_target: null, mockup_viewport: null, mockup_x_pct: null, quote: '😀x' },
  ]);
  const after = await db.query<{ user_id: string; count: number }>("select user_id,count(*)::int as count from notifications where type='approval_comment' group by user_id");
  assert.deepEqual(after.rows, [{ user_id: assignee, count: Number(before.rows[0].count) + 3 }]);
});

test('156 rejects malformed anchors, cross-scope anchors, and non-staff writes', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  const request = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const item = await currentItem(db, request);
  const root = await insertComment(db, request, pin);
  for (const data of [
    { ...pin, mockup_viewport: null }, { ...pin, mockup_viewport: 'tablet' },
    { ...pin, mockup_x_pct: -1 }, { ...pin, mockup_x_pct: 'NaN' }, { ...pin, mockup_y_pct: 101 },
    { ...pin, mockup_y_pct: null }, { ...pin, mockup_selector: 'div, *' }, { ...pin, mockup_selector: 'a:nth-of-type(' + '1'.repeat(240) + ')' },
    { ...pin, quote: 'mixed' }, { ...pin, author_kind: 'client' }, { ...pin, author_user_id: viewer },
    { ...pin, suggested_text: 'Client suggestion' }, { ...pin, parent_id: root }, { ...pin, pin_target: 'mockup' },
    { ...highlight, range_start: null }, { ...highlight, range_end: 8 }, { ...highlight, quote_hash: hash('wrong') },
    { ...highlight, quote_prefix: 'x'.repeat(65) }, { ...highlight, quote_suffix: null },
    { ...highlight, mockup_x_pct: 0 }, { ...general, mockup_x_pct: 0 }, { ...general, parent_id: root, author_kind: 'client' },
  ]) await assert.rejects(insertComment(db, request, data, item), error => ['23514', '42501'].includes(error.code), JSON.stringify(data));
  const foreign = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  await assert.rejects(insertComment(db, foreign, general, item), { code: '23514' });
  const page = await createDraft(db, { itemType: 'page', items: [pageItem] });
  await assert.rejects(insertComment(db, page, pin), { code: '23514' });
  await assert.rejects(insertComment(db, page, highlight), { code: '23514' });
  await assert.rejects(db.query('update approval_comments set mockup_y_pct=10 where id=$1', [root]), { code: '42501' });
  assert.equal((await postVersion(db, request, [{ itemId: item.id, payload: mockupPayload() }])).ok, true);
  await assert.rejects(insertComment(db, request, { ...general, parent_id: root }), { code: '23514' });
});

test('156 retains earlier page anchors and GBP photo-position comments and projections', async t => {
  const db = await mockupDatabase(t);
  const page = await createDraft(db, { itemType: 'page', items: [pageItem] });
  const pageVersion = await currentItem(db, page);
  const { rows } = await db.query<{ outline: { sectionId: string; blocks: { blockId: string; hash: string }[] }[] }>(
    'select outline from approval_item_versions where id=$1', [pageVersion.current_version_id]);
  const [section] = rows[0].outline;
  const block = section.blocks[0];
  await insertComment(db, page, { anchor_kind: 'pin', pin_target: 'mockup', target_hash: hash(pageItem.photoPath) });
  await db.exec(migration156);
  await insertComment(db, page, { anchor_kind: 'pin', pin_target: 'mockup', target_hash: hash(pageItem.photoPath) });
  await insertComment(db, page, { ...highlight, range_start: 0, range_end: 7, quote: 'Example', quote_hash: hash('Example'),
    block_id: block.blockId, section_id: section.sectionId, target_hash: block.hash });
  const token = hash('public-page-156');
  assert.equal((await send(db, page, token)).ok, true);
  const publicPage = await call(db, 'select get_approval_item_by_token($1,$2,$3) result', [token, pageVersion.id, now]);
  assert.equal(publicPage.comments.length, 3);
  assert.doesNotMatch(JSON.stringify(publicPage), /mockup_viewport|mockup_selector|mockup_[xy]_pct/);

  const gbp = await createDraft(db);
  const gbpVersion = await currentItem(db, gbp);
  const gbpToken = hash('public-gbp-156');
  assert.equal((await send(db, gbp, gbpToken)).ok, true);
  await insertComment(db, gbp, { ...general, author_kind: 'client', author_user_id: null, photo_position: 1, body: 'GBP feedback' });
  const publicGbp = await call(db, 'select get_gbp_approval_by_token($1,$2) result', [gbpToken, now]);
  assert.match(JSON.stringify(publicGbp), /"body":"GBP feedback","photoPosition":1/);
  await assert.rejects(insertComment(db, gbp, { ...pin, photo_position: 1 }, gbpVersion), { code: '23514' });
});

test('156 inherits org-member RLS and service-only execution, and resolves or reopens staff threads', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  const request = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const root = await insertComment(db, request, pin);
  const reply = await insertComment(db, request, { ...general, parent_id: root });
  const functions = [
    'approval_comment_scope()', 'get_approval_by_token(text,timestamptz)', 'get_approval_item_by_token(text,uuid,timestamptz)',
    'resolve_approval_comment(uuid,uuid,uuid,timestamptz)', 'reopen_approval_comment(uuid,uuid,timestamptz)',
  ];
  for (const name of functions) {
    const permissions = await db.query("select prosecdef,proconfig,has_function_privilege('anon',oid,'execute') anon, has_function_privilege('authenticated',oid,'execute') authenticated, has_function_privilege('service_role',oid,'execute') service from pg_proc where oid=$1::regprocedure", [name]);
    assert.deepEqual(permissions.rows[0], { prosecdef: true, proconfig: ['search_path=pg_catalog, public'], anon: false, authenticated: false, service: true });
  }
  await db.exec("set role authenticated; set test.org='" + otherOrg + "'");
  assert.deepEqual((await db.query('select id from approval_comments')).rows, []);
  await db.exec("set test.org='" + org + "'");
  assert.equal((await db.query('select id from approval_comments')).rows.length, 2);
  await assert.rejects(db.query('update approval_comments set resolved_at=now() where id=$1', [root]), { code: '42501' });
  await db.exec('set role anon');
  await assert.rejects(db.query('select id from approval_comments'), { code: '42501' });

  await db.exec('set role service_role');
  const resolve = (actor: string, id = root) => call(db, 'select resolve_approval_comment($1,$2,null,$3) result', [actor, id, now]);
  const reopen = () => call(db, 'select reopen_approval_comment($1,$2,$3) result', [member, root, now]);
  assert.deepEqual(await resolve(viewer), { ok: false, code: 'forbidden' });
  assert.equal((await resolve(member)).ok, true);
  assert.deepEqual((await db.query('select resolved_by, resolved_at is not null as resolved from approval_comments where id=$1', [root])).rows[0], { resolved_by: member, resolved: true });
  await assert.rejects(resolve(member, reply), { code: '42501' });
  assert.equal((await reopen()).ok, true);
  assert.deepEqual((await db.query('select resolved_by, resolved_at from approval_comments where id=$1', [root])).rows[0], { resolved_by: null, resolved_at: null });
  await db.exec('reset role');
  assert.equal((await call(db, 'select archive_approval_request($1,$2,$3) result', [owner, request, now])).ok, true);
  await assert.rejects(resolve(member), { code: '42501' });
});

test('156 public token projections reject mockup feedback even with an injected legacy link', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  const request = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const item = await currentItem(db, request);
  for (const anchor of [pin, highlight, general]) await insertComment(db, request, anchor);
  const publicToken = hash('manually-injected-public-token-156');
  const internalToken = hash('manually-injected-internal-token-156');
  await db.exec('alter table approval_links disable trigger approval_mockup_link_guard; alter table approval_internal_links disable trigger approval_mockup_link_guard');
  await db.query('insert into approval_links (request_id,organization_id,token_hash,expires_at,created_by) values ($1,$2,$3,$4,$5)', [request, org, publicToken, expiry, owner]);
  await db.query("insert into approval_internal_links (request_id,organization_id,client_id,scope,token_hash,expires_at,created_by,created_at) values ($1,$2,$3,'request',$4,$5,$6,$5::timestamptz - interval '7 days')", [request, org, client, internalToken, expiry, owner]);
  for (const [sql, args] of [
    ['get_approval_by_token($1,$2)', [publicToken, now]],
    ['get_gbp_approval_by_token($1,$2)', [publicToken, now]],
    ['get_approval_item_by_token($1,$2,$3)', [publicToken, item.id, now]],
    ['submit_approval($1,$2,null,$3)', [publicToken, '{}', now]],
    ['get_approval_internal_review($1,$2)', [internalToken, now]],
    ['submit_approval_internal_feedback($1,$2,$3,$4,$5,$6,$7,$8)', [internalToken, item.id, item.current_version_id, 'Viewer', 'approved', null, 'legacy-key', now]],
  ] as const) assert.equal((await call(db, 'select ' + sql + ' result', [...args])).ok, false, sql);
});

test('156 is mirrored in the full schema', () => {
  assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').endsWith(migration156));
});
