import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDraft, postVersion, send } from '../test-support/approval-database';
import { approvalTypes } from './registry';
import { currentItem, migration155, mockupDatabase, mockupPayload } from './mockup-test-support';
import { assignee, call, client, expiry, hash, now, org, otherOrg, owner, task, viewer } from './test-database';

test('155 registers HTML-only mockup versions and enforces payload, item isolation and draft state', async t => {
  const db = await mockupDatabase(t);
  assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').includes(migration155));
  const payload = mockupPayload();
  assert.deepEqual(approvalTypes.mockup.schema.parse(payload), payload);
  assert.deepEqual(approvalTypes.mockup.clientVisibleFields, []);
  assert.deepEqual(approvalTypes.mockup.visibleSnapshot(payload, null), {});
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload }] });
  const item = await currentItem(db, requestId);
  assert.deepEqual((await db.query(
    'select version_no,payload,photo_paths from approval_item_versions where id=$1', [item.current_version_id],
  )).rows, [{ version_no: 1, payload, photo_paths: [] }]);

  const gbp = await createDraft(db);
  const insert = (requestId: string, type: string) => db.query(
    'insert into approval_items(organization_id,request_id,item_type,position) values($1,$2,$3,2)', [org, requestId, type],
  );
  await assert.rejects(insert(requestId, 'gbp_post'), /item type differs/);
  await assert.rejects(insert(gbp, 'mockup'), /item type differs/);
  await assert.rejects(insert(requestId, 'mockup'), /approval_items_one_mockup_per_request/);
  await assert.rejects(db.query("update approval_requests set item_type='mockup' where id=$1", [gbp]), /type cannot change/);
  await assert.rejects(db.query("update approval_items set item_type='gbp_post' where id=$1", [item.id]), /identity cannot change/);
  await assert.rejects(db.query("update approval_requests set stage='sent',sent_at=$2 where id=$1", [requestId, now]), /mockup_draft_check/);
  await assert.rejects(db.query('update approval_items set released_version_id=current_version_id where id=$1', [item.id]), /mockup_unreleased_check/);
  const revise = (payload: object) => postVersion(db, requestId, [{ itemId: item.id, payload }]);
  for (const invalid of [{}, mockupPayload(otherOrg), { ...payload, docUrl: 'http://docs.example.test' },
    { ...payload, docUrl: 'https://example.test\\@example.test' },
    { ...payload, desktopPngKey: mockupPayload().htmlKey.replace('.html', '.png') }]) {
    assert.equal((await revise(invalid)).ok, false);
  }
  const target = [owner, org, client, task, 'mockup', 'Mockup'];
  const create = (entries: object[], actor = owner) => call(db,
    "select create_approval_request($1,$2,$3,$4,$5,$6,null,'[]',$7) result",
    [actor, ...target.slice(1), JSON.stringify(entries)],
  );
  assert.equal((await create([{ position: 1, payload }], viewer)).code, 'forbidden');
  assert.equal((await create([{ position: 1, payload }, { position: 2, payload }])).code, 'invalid_request');
  assert.equal((await create([{ position: 1, itemType: 'page', payload }])).code, 'invalid_request');
  assert.equal((await postVersion(db, gbp, [{ itemId: (await currentItem(db, gbp)).id, payload }])).ok, false);
  assert.equal((await revise({ ...mockupPayload(), desktopPngKey: null, mobilePngKey: null, docUrl: 'https://docs.example.test/spec' })).ok, true);
});

test('send, release, client link RPCs and internal links refuse mockups even with a forged token row', async t => {
  const db = await mockupDatabase(t);
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const item = await currentItem(db, requestId);
  const token = hash('mockup boundary');
  assert.equal((await send(db, requestId, token)).code, 'internal_only');
  for (const [name, args] of [
    ['release_approval_revision', [owner, requestId, now]],
    ['issue_gbp_approval_link', [owner, requestId, token, expiry, now]],
    ['extend_gbp_approval_link', [owner, requestId, expiry, now]],
    ['revoke_gbp_approval_link', [owner, requestId, now]],
  ] as const) {
    const params = args.map((_, i) => `$${i + 1}`).join(',');
    assert.equal((await call(db, `select ${name}(${params}) result`, [...args])).code, 'internal_only', name);
  }
  const issueInternal = () => call(db, 'select issue_approval_internal_link($1,null,$2,null,$3,7,null,$4,$5) result',
    [owner, requestId, token, org, now]);
  assert.equal((await issueInternal()).code, 'not_found');
  const clientLink = () => db.query('insert into approval_links(organization_id,request_id,token_hash,expires_at,created_by) values($1,$2,$3,$4,$5)',
    [org, requestId, token, expiry, owner]);
  const internalLink = () => db.query(`insert into approval_internal_links(organization_id,client_id,request_id,scope,token_hash,
    created_by,created_at,expires_at) values($1,$2,$3,'request',$4,$5,$6::timestamptz,$6::timestamptz + interval '7 days')`,
  [org, client, requestId, token, owner, now]);
  await assert.rejects(clientLink(), /cannot have approval links/);
  await assert.rejects(internalLink(), /cannot have approval links/);

  // Model a bad restore with a row that bypassed the insert trigger. The RPC
  // checks still deny reads, decisions and replacement upload reservations.
  await db.exec('alter table approval_links disable trigger approval_mockup_link_guard; alter table approval_internal_links disable trigger approval_mockup_link_guard;');
  await clientLink();
  await internalLink();
  const submission = JSON.stringify({ idempotencyKey: 'response-key', requestHash: hash('response'), respondentName: 'Client',
    displayedVersionIds: [item.current_version_id], decisions: [], answers: [] });
  for (const [name, args] of [
    ['get_gbp_approval_by_token', [token, now]], ['get_approval_by_token', [token, now]],
    ['get_approval_item_by_token', [token, item.id, now]], ['get_approval_internal_review', [token, now]],
    ['submit_approval', [token, submission, null, now]], ['submit_gbp_approval', [token, submission, null, now]],
    ['reserve_gbp_approval_upload', [token, 'image/png', 100, now]],
    ['reserve_approval_image_upload', [token, item.id, item.current_version_id, 'image/png', 100, now]],
    ['submit_approval_internal_feedback', [token, item.id, item.current_version_id, 'Guest', 'approved', null, 'feedback-key', now]],
    ['submit_approval_internal_feedback', [token, item.id, item.current_version_id, 'Guest', 'approved', null, 'feedback-key', now, 1]],
  ] as const) {
    const params = args.map((_, i) => `$${i + 1}`).join(',');
    assert.deepEqual(await call(db, `select ${name}(${params}) result`, [...args]), { ok: false, code: 'not_found' }, name);
  }
});

test('staff decisions and threaded comments use existing records and notify only organization assignees', async t => {
  const db = await mockupDatabase(t);
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const item = await currentItem(db, requestId);
  const record = (actor: string, decision: string, note: string | null) => call(db,
    'select record_approval_staff_review($1,$2,$3,$4,$5,$6,$7) result',
    [actor, requestId, item.id, item.current_version_id, decision, note, []]);
  assert.equal((await record(viewer, 'approved', null)).code, 'forbidden');
  assert.equal((await record(owner, 'changes_requested', '   ')).code, 'invalid_request');
  assert.equal((await record(owner, 'changes_requested', 'Update the CTA')).ok, true);
  assert.equal((await record(owner, 'approved', null)).ok, true);
  const comment = (parent: string | null, actor = owner, kind = 'staff') => db.query<{ id: string }>(
    `insert into approval_comments(organization_id,request_id,item_id,version_id,author_kind,author_user_id,author_name,anchor_kind,body,parent_id)
    values($1,$2,$3,$4,$5,$6,'Staff','page','Comment',$7) returning id`,
    [org, requestId, item.id, item.current_version_id, kind, actor, parent]);
  const root = (await comment(null)).rows[0].id;
  await comment(root);
  await assert.rejects(comment(null, viewer), /require a staff writer/);
  await assert.rejects(comment(null, owner, 'client'), /not released/);
  const replacement = { itemId: item.id, expectedVersionId: item.current_version_id, payload: mockupPayload() };
  assert.equal((await postVersion(db, requestId, [replacement])).ok, true);
  assert.deepEqual(await postVersion(db, requestId, [replacement]), { ok: true, changed: false });
  assert.equal((await record(owner, 'approved', null)).code, 'refresh_required');
  const { rows: [latest] } = await db.query(`select i.released_version_id, r.stage,
    (select count(*)::int from approval_staff_reviews s where s.version_id=i.current_version_id) as reviews
    from approval_items i join approval_requests r on r.id=i.request_id where i.id=$1`, [item.id]);
  assert.deepEqual(latest, { released_version_id: null, stage: 'draft', reviews: 0 });
  const notifications = await db.query<{ type: string; user_id: string }>(
    'select type,user_id from notifications where entity_id=$1 order by type', [requestId]);
  assert.deepEqual(notifications.rows.map(row => row.type), [
    'approval_comment', 'approval_comment', 'approval_decision', 'approval_decision', 'approval_draft_ready', 'approval_draft_ready',
  ]);
  assert.ok(notifications.rows.every(row => row.user_id === assignee));
});

test('private bucket RLS scopes inserts, prevents bearer reads, and RPCs are service-role only', async t => {
  const db = await mockupDatabase(t);
  assert.deepEqual((await db.query("select public,file_size_limit,allowed_mime_types from storage.buckets where id='design-mockups'")).rows,
    [{ public: false, file_size_limit: 20971520, allowed_mime_types: ['text/html', 'image/png'] }]);
  await db.exec(`create policy broad_storage_test on storage.objects for all using (true) with check (true);
    create policy staff_storage_insert_test on storage.objects for insert to authenticated with check (true);`);
  const insert = (key: string) => db.query("insert into storage.objects(bucket_id,name) values('design-mockups',$1)", [key]);
  const one = mockupPayload().htmlKey;
  await db.exec(`set role authenticated; set test.org = '${org}'; set request.jwt.claim.sub = '${owner}'`);
  await insert(one);
  await assert.rejects(insert(mockupPayload(otherOrg).htmlKey), /row-level security/);
  assert.deepEqual((await db.query("select name from storage.objects where bucket_id='design-mockups'")).rows, []);
  assert.equal((await db.query("update storage.objects set name='renamed' where name=$1", [one])).affectedRows, 0);
  assert.equal((await db.query('delete from storage.objects where name=$1', [one])).affectedRows, 0);
  await db.exec(`set request.jwt.claim.sub = '${viewer}'`);
  await assert.rejects(insert(mockupPayload().htmlKey), /row-level security/);
  await db.exec("reset role; set role anon; set test.org = ''; set request.jwt.claim.sub = ''");
  assert.deepEqual((await db.query("select name from storage.objects where bucket_id='design-mockups'")).rows, []);
  await assert.rejects(insert(mockupPayload().htmlKey), /row-level security/);
  await db.exec('reset role');

  const result = await db.query<{ prosecdef: boolean; proconfig: string[]; staff: boolean; anon: boolean; auth: boolean }>(`
    select prosecdef,proconfig,has_function_privilege('service_role',p.oid,'execute') staff,
      has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('authenticated',p.oid,'execute') auth
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace and n.nspname='public'
    where proname in ('create_approval_request','post_approval_version','update_approval_draft','send_approval_request',
      'release_approval_revision','issue_gbp_approval_link','extend_gbp_approval_link','revoke_gbp_approval_link',
      'get_gbp_approval_by_token','get_approval_by_token','get_approval_item_by_token','submit_approval','submit_gbp_approval',
      'reserve_gbp_approval_upload','reserve_approval_image_upload','issue_approval_internal_link','get_approval_internal_review',
      'submit_approval_internal_feedback','record_approval_staff_review')`);
  assert.equal(result.rows.length, 20);
  for (const row of result.rows) assert.deepEqual(row,
    { prosecdef: true, proconfig: ['search_path=pg_catalog, public'], staff: true, anon: false, auth: false });

  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  await db.exec(`set role authenticated; set test.org = '${otherOrg}'`);
  assert.equal((await db.query('select id from approval_requests where id=$1', [requestId])).rows.length, 0);
  await db.exec(`set test.org = '${org}'`);
  assert.equal((await db.query('select id from approval_requests where id=$1', [requestId])).rows.length, 1);
  await assert.rejects(db.query('update approval_requests set title=$2 where id=$1', [requestId, 'Rewrite']), /permission denied/);
  await db.exec('reset role; set role anon');
  await assert.rejects(db.query('select id from approval_requests where id=$1', [requestId]), /permission denied/);
  await db.exec('reset role');
});
