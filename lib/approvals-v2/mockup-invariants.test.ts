import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { createDraft, postVersion, send } from '../test-support/approval-database';
import { createBotMockup, currentItem, migration156, mockupBotId, mockupDatabase, mockupPayload, seedMockupBot } from './mockup-test-support';
import { call, client, expiry, hash, now, org, owner, post } from './test-database';

const page = { position: 1, payload: {
  schemaVersion: 1, pageKind: 'city', title: 'Client page', metaTitle: 'Client page',
  metaDescription: 'Homepage for a client', slug: 'client-page', body: { type: 'doc', content: [] },
} };
const shapes = fc.array(fc.constantFrom('mockup', 'gbp_post', 'page'), { maxLength: 4 });
const action = fc.record({
  target: fc.nat(7),
  kind: fc.constantFrom('send', 'issue', 'release', 'draft', 'archive', 'unarchive', 'version', 'mixed', 'review', 'internal', 'read', 'respond', 'pin', 'highlight', 'general', 'reply', 'resolve', 'reopen'),
});

test('arbitrary staff actions keep mockups and their comments private across client and internal tokens', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  await fc.assert(fc.asyncProperty(shapes, fc.array(action, { minLength: 1, maxLength: 20 }), async (extra, actions) => {
    await db.exec('begin');
    try {
      const hidden = new Set<string>();
      const privateThreads = new Map<string, { id: string; version: string }>();
      await seedMockupBot(db);
      const picks = ['mockup', 'gbp_post', 'page', 'mockup', ...extra] as const;
      const requests = [];
      for (const [index, itemType] of picks.entries()) {
        const payload = mockupPayload(org, index % 2 === 0);
        const id = index === 3
          ? (await createBotMockup(db, payload)).requestId as string
          : await createDraft(db, { itemType, items: [
            itemType === 'mockup' ? { position: 1, payload } : itemType === 'page' ? page : post('Client post'),
          ] });
        const item = await currentItem(db, id);
        if (itemType === 'mockup') for (const secret of [id, item.id, ...Object.values(payload)]) hidden.add(secret);
        requests.push({ id, itemId: item.id, itemType, token: hash(`property-client-${index}`), irToken: hash(`property-internal-${index}`) });
      }
      // Validate the positive controls through the same migration and projections.
      assert.equal((await send(db, requests[1].id, requests[1].token)).ok, true);
      assert.equal((await send(db, requests[2].id, requests[2].token)).ok, true);
      assert.equal((await call(db, 'select get_approval_by_token($1,$2) result', [requests[1].token, now])).state, 'active');
      assert.equal((await call(db, 'select get_approval_item_by_token($1,$2,$3) result', [requests[2].token, requests[2].itemId, now])).ok, true);
      const privateRequests = requests.filter(request => request.itemType === 'mockup');
      // A client-scoped /ir link can exist even in an org that also has staff mockups.
      const clientInternal = hash('property-client-ir');
      assert.equal((await call(db, 'select issue_approval_internal_link(null,$1,null,$2,$3,7,$4,$5,$6) result',
        [mockupBotId, client, clientInternal, 'property-client-internal', org, now])).ok, true);

      const publicPayload = (value: unknown) => {
        const json = JSON.stringify(value);
        for (const secret of hidden) assert.equal(json.includes(secret), false, secret);
        assert.doesNotMatch(json, /"(?:htmlKey|desktopPngKey|mobilePngKey)"|"itemType":"mockup"/);
      };
      for (const [index, { target, kind }] of actions.entries()) {
        const request = requests[target % requests.length];
        const { id, itemId, itemType, token } = request;
        const isMockup = itemType === 'mockup';
        let result: Record<string, unknown>;
        if (isMockup && ['pin', 'highlight', 'general', 'reply'].includes(kind)) {
          const current = await currentItem(db, id);
          const prior = privateThreads.get(id);
          const archived = (await db.query<{ archived: boolean }>(
            'select archived_at is not null as archived from approval_requests where id=$1', [id])).rows[0].archived;
          if (!archived && (kind !== 'reply' || prior)) {
            const secret = hash('private-comment-' + id + '-' + index);
            hidden.add(secret);
            const replyTo = kind === 'reply' ? prior!.id : null;
            const versionId = kind === 'reply' ? prior!.version : current.current_version_id;
            const quote = kind === 'highlight' ? 'one secret quote' : null;
            const { rows } = await db.query<{ id: string }>(`insert into approval_comments
              (organization_id,request_id,item_id,version_id,parent_id,author_kind,author_user_id,author_name,body,
              anchor_kind,pin_target,mockup_viewport,mockup_x_pct,mockup_y_pct,range_start,range_end,quote,quote_hash,quote_prefix,quote_suffix)
              values($1,$2,$3,$4,$5,'staff',$6,'Reviewer',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
            [org, id, itemId, versionId, replyTo, owner, secret, kind === 'pin' || kind === 'highlight' ? kind : 'page',
              kind === 'pin' ? 'design' : null, kind === 'pin' ? 'desktop' : null, kind === 'pin' ? 25 : null, kind === 'pin' ? 75 : null,
              quote ? 0 : null, quote?.length ?? null, quote, quote ? hash(quote) : null, quote ? '' : null, quote ? '' : null]);
            hidden.add(rows[0].id);
            if (!replyTo) privateThreads.set(id, { id: rows[0].id, version: versionId });
          }
        }
        switch (kind) {
          case 'send':
            result = await send(db, id, token);
            if (isMockup) assert.equal(result.ok, false);
            break;
          case 'issue':
            result = await call(db, 'select issue_gbp_approval_link($1,$2,$3,$4,$5) result', [owner, id, token, expiry, now]);
            if (isMockup) assert.equal(result.ok, false);
            break;
          case 'release':
            result = await call(db, 'select release_approval_revision($1,$2,$3) result', [owner, id, now]);
            if (isMockup) assert.equal(result.ok, false);
            break;
          case 'internal':
            request.irToken = hash(`property-internal-action-${index}`);
            result = await call(db, 'select issue_approval_internal_link($1,null,$2,null,$3,7,null,$4,$5) result',
              [owner, id, request.irToken, org, now]);
            if (isMockup) assert.equal(result.ok, false);
            break;
          case 'draft':
            await call(db, 'select return_approval_to_draft($1,$2,$3) result', [owner, id, now]);
            break;
          case 'archive':
          case 'unarchive':
            await call(db, `select ${kind}_approval_request($1,$2,$3) result`, [owner, id, now]);
            break;
          case 'version': {
            const payload = mockupPayload(org, index % 2 === 1);
            const entry = isMockup ? { payload } : itemType === 'page' ? page : post(`Client revision ${index}`);
            if (isMockup) for (const key of Object.values(payload)) hidden.add(key);
            await postVersion(db, id, [{ itemId, ...entry, changeNote: 'Updated draft' }]);
            break;
          }
          case 'mixed': {
            const payload = mockupPayload();
            hidden.add(payload.htmlKey);
            result = await postVersion(db, id, [{ itemId, itemType: isMockup ? 'page' : 'mockup', payload }]);
            assert.equal(result.ok, false);
            if (itemType === 'page') {
              const attempt = await postVersion(db, id, [{ itemId, payload: { ...page.payload, ...payload }, changeNote: 'Mixed payload' }]);
              assert.equal(attempt.ok, false);
            }
            break;
          }
          case 'review': {
            const { current_version_id } = await currentItem(db, id);
            await call(db, 'select record_approval_staff_review($1,$2,$3,$4,$5,$6,$7) result',
              [owner, id, itemId, current_version_id, 'changes_requested', 'Review this draft again', []]);
            break;
          }
          case 'respond': {
            const { current_version_id } = await currentItem(db, id);
            result = await call(db, 'select submit_approval($1,$2,null,$3) result', [token, JSON.stringify({
              idempotencyKey: `property-response-${index}`, requestHash: hash(`response-${index}`), respondentName: 'Client',
              displayedVersionIds: [current_version_id], decisions: [{ itemId, versionId: current_version_id, decision: 'approved' }], answers: [],
            }), now]);
            if (isMockup) assert.equal(result.ok, false);
            publicPayload(result);
            break;
          }
          case 'resolve':
          case 'reopen': {
            const thread = privateThreads.get(id);
            if (!thread) break;
            const archived = (await db.query<{ archived: boolean }>(
              'select archived_at is not null as archived from approval_requests where id=$1', [id])).rows[0].archived;
            if (!archived) await call(db, 'select ' + (kind === 'resolve' ? 'resolve_approval_comment($1,$2,null,$3)' : 'reopen_approval_comment($1,$2,$3)') + ' result',
              [owner, thread.id, now]);
            break;
          }
          case 'read':
            publicPayload(await call(db, 'select get_approval_item_by_token($1,$2,$3) result', [token, itemId, now]));
            break;
        }

        const { rows } = await db.query(`select r.id
          from approval_requests r join approval_items i on i.request_id=r.id
          where r.id=any($1::uuid[]) and (r.stage<>'draft' or r.sent_at is not null
            or i.released_version_id is not null or i.previous_released_version_id is not null
            or exists(select 1 from approval_links l where l.request_id=r.id)
            or exists(select 1 from approval_internal_links l where l.request_id=r.id))`, [privateRequests.map(request => request.id)]);
        assert.deepEqual(rows, []);
        for (const request of requests) {
          const review = await call(db, 'select get_approval_by_token($1,$2) result', [request.token, now]);
          const internal = await call(db, 'select get_approval_internal_review($1,$2) result', [request.irToken, now]);
          if (request.itemType === 'mockup') {
            assert.deepEqual(review, { ok: false, code: 'not_found' });
            assert.deepEqual(internal, { ok: false, code: 'not_found' });
          }
          publicPayload(review);
          publicPayload(await call(db, 'select get_gbp_approval_by_token($1,$2) result', [request.token, now]));
          publicPayload(internal);
        }
        publicPayload(await call(db, 'select get_approval_internal_review($1,$2) result', [clientInternal, now]));
      }
    } finally {
      await db.exec('rollback');
    }
  }), { numRuns: 30, seed: 155, verbose: true, includeErrorInReport: true });
});
