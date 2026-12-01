import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST as liveComplete } from '../../app/api/bots/mockups/complete/route';
import { POST as liveReserve } from '../../app/api/bots/mockups/route';
import { middleware } from '../../middleware';
import { maxMockupBytes } from '../approvals-v2/mockup';
import { client, org, otherClient, otherOrg, otherTask, owner, task } from '../approvals-v2/test-database';
import type { createAdminClient } from '../supabase/admin';
import { hashBotKey } from './keys';
import { createBotMockupRoute } from './mockups';

const paths = ['/api/bots/mockups', '/api/bots/mockups/complete'];
const authorization = 'Bearer seo_bot_mockup_fixture';
const keyId = randomUUID();
const approvalId = randomUUID();
const itemId = randomUUID();
const initialVersionId = randomUUID();
const html = { kind: 'html', contentType: 'text/html', size: 100 };
const desktop = { kind: 'desktop_png', contentType: 'image/png', size: 200 };
const mobile = { kind: 'mobile_png', contentType: 'image/png', size: 300 };
const reserveBody = { idempotencyKey: 'reserve-design', taskId: task, files: [html] };

type Row = Record<string, unknown>;
type Upload = { kind: string; objectKey: string; signedUrl: string; method: string; headers: Record<string, string> };
function fixture() {
  const records: Record<string, Row[]> = {
    bot_api_keys: [{ id: keyId, organization_id: org, name: 'web-design-cro', revoked_at: null, key_hash: hashBotKey(authorization.slice(7)) }],
    bot_operations: [],
    users: [{ id: owner }],
    tasks: [{ id: task, organization_id: org, client_id: client }, { id: otherTask, organization_id: otherOrg, client_id: otherClient }],
    approval_requests: [{ id: approvalId, organization_id: org, task_id: task, client_id: client, item_type: 'mockup', archived_at: null }],
    approval_items: [{ id: itemId, request_id: approvalId, organization_id: org, item_type: 'mockup', current_version_id: initialVersionId }],
  };
  const signed = new Set<string>();
  const stored = new Map<string, { contentType: string; size: number }>();
  const calls: Row[] = [];
  const admin = {
    from(table: string) {
      let rows = records[table];
      let duplicate = false;
      const query = {
        eq(column: string, value: unknown) { rows = rows.filter(row => row[column] === value); return query; },
        select() { return query; },
        insert(row: Row) {
          duplicate = rows.some(previous => previous.bot_key_id === row.bot_key_id && previous.idempotency_key === row.idempotency_key);
          if (!duplicate) rows.push(row);
          rows = [row];
          return query;
        },
        async single() { return duplicate ? { error: { code: '23505' } } : { data: rows[0] }; },
        async maybeSingle() { return { data: rows[0] ?? null }; },
      };
      return query;
    },
    storage: { from(bucket: string) {
      assert.equal(bucket, 'design-mockups');
      return {
        async createSignedUploadUrl(key: string, options: Row) {
          assert.deepEqual(options, { upsert: false });
          signed.add(key);
          return { data: { signedUrl: 'https://storage.example.test/upload/' + key + '?token=fixture' } };
        },
        async info(key: string) { return { data: stored.get(key) }; },
      };
    } },
    async rpc(name: string, args: Row) {
      assert.equal(name, 'complete_bot_mockup_upload');
      calls.push(args);
      const reserve = records.bot_operations.find(row => row.id === args.p_upload_id);
      assert.ok(reserve);
      const { approvalId: existingId } = (reserve.response as { target: { approvalId?: string } }).target;
      const data = {
        ok: true, approvalId: existingId ?? randomUUID(),
        itemId: existingId ? itemId : randomUUID(), versionId: randomUUID(), versionNo: existingId ? 2 : 1,
      };
      records.bot_operations.push({
        bot_key_id: args.p_bot_key_id, organization_id: org, idempotency_key: args.p_idempotency_key,
        request_hash: args.p_request_hash, response: data, status: 'completed',
      });
      return { data };
    },
  } as unknown as ReturnType<typeof createAdminClient>;
  const deps = { createAdminClient: () => admin, resolveBotActorLookup: () => ({ kind: 'id' as const, value: owner }) };
  function request(operation: 'reserve' | 'complete', body: object, auth: string | null = authorization) {
    const handler = createBotMockupRoute(operation, deps);
    return handler(new Request('https://agency.example.test' + paths[operation === 'reserve' ? 0 : 1], {
      method: 'POST', headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body),
    }));
  }
  async function reserve(body: { files: typeof reserveBody.files } & Row = reserveBody) {
    const response = await request('reserve', body);
    assert.equal(response.status, 200, await response.clone().text());
    const data = await response.json() as { uploadId: string; uploads: Upload[] };
    for (const { kind, objectKey } of data.uploads) {
      const file = body.files.find(file => file.kind === kind);
      assert.ok(file);
      stored.set(objectKey, file);
    }
    return {
      ...data,
      completion: {
        idempotencyKey: 'complete-design', taskId: task, uploadId: data.uploadId,
        files: data.uploads.map(({ kind, objectKey }) => ({ kind, objectKey })),
      },
    };
  }
  return { records, signed, stored, calls, request, reserve };
}

test('middleware routes both POSTs to bearer auth and blocks bot access to staff and guest viewers', async () => {
  for (const [path, handler] of [[paths[0], liveReserve], [paths[1], liveComplete]] as const) {
    assert.equal((await handler(new Request('https://agency.example.test' + path, { method: 'POST' }))).status, 401);
    for (const auth of [null, authorization, 'Bearer session-token']) {
      const request = new NextRequest('https://agency.example.test' + path, {
        method: 'POST', headers: auth ? { authorization: auth } : {},
      });
      assert.equal((await middleware(request)).headers.get('x-middleware-next'), '1');
    }
    assert.equal((await middleware(new NextRequest('https://agency.example.test' + path, {
      headers: { authorization },
    }))).status, 403);
  }
  for (const path of ['/approvals/abc/mockup', '/ir/example', '/api/approval-requests/abc/send']) {
    assert.equal((await middleware(new NextRequest('https://agency.example.test' + path, {
      method: 'POST', headers: { authorization },
    }))).status, 403);
  }
});

test('both routes require a valid, live bot bearer key', async () => {
  const f = fixture();
  for (const route of ['reserve', 'complete'] as const) {
    for (const auth of [null, 'Bearer seo_bot_invalid', 'Bearer other-token']) {
      assert.equal((await f.request(route, {}, auth)).status, 401);
    }
    f.records.bot_api_keys[0].revoked_at = 'revoked';
    assert.equal((await f.request(route, {})).status, 401);
  }
});

test('both routes reject forbidden and unknown fields and require a timer-style idempotency key', async () => {
  const f = fixture();
  for (const route of ['reserve', 'complete'] as const) {
    for (const field of ['organizationId', 'userId', 'actorId', 'role']) {
      assert.equal((await f.request(route, { ...reserveBody, [field]: 'invalid' })).status, 403);
    }
    for (const field of ['send', 'hours', 'time', 'link', 'releasedVersionId']) {
      assert.equal((await f.request(route, { ...reserveBody, [field]: 'invalid' })).status, 400);
    }
    assert.equal((await f.request(route, { ...reserveBody, idempotencyKey: 'short' })).status, 400);
  }
});

test('reserve looks up the task and approval within the organization, client and task', async () => {
  const f = fixture();
  for (const body of [{ taskId: otherTask }, { clientId: otherClient }]) {
    assert.equal((await f.request('reserve', { ...reserveBody, ...body })).status, 404);
  }
  const target = f.records.approval_requests[0];
  for (const fields of [{ item_type: 'page' }, { organization_id: otherOrg }, { task_id: otherTask }]) {
    const original = { ...target };
    Object.assign(target, fields);
    assert.equal((await f.request('reserve', { ...reserveBody, approvalId })).status, 404);
    Object.assign(target, original);
  }
  target.archived_at = 'archived';
  assert.equal((await f.request('reserve', { ...reserveBody, approvalId })).status, 409);
  assert.equal(f.signed.size, 0);
});

test('reserve rejects missing HTML, duplicate slots, bad MIME types and invalid sizes', async () => {
  const f = fixture();
  for (const files of [[], [desktop], [html, html], [html, desktop, desktop], [html, mobile, mobile],
    [{ ...html, contentType: 'image/png' }], [html, { ...mobile, contentType: 'text/html' }],
    [{ ...html, size: maxMockupBytes + 1 }], [{ ...html, size: 0 }], [{ ...html, size: 2.5 }]]) {
    assert.equal((await f.request('reserve', { ...reserveBody, files })).status, 400);
  }
  assert.equal(f.signed.size, 0);
});

test('HTML-only reserve and complete return stable upload and approval identities', async () => {
  const f = fixture();
  const r = await f.reserve();
  const [upload] = r.uploads;
  assert.equal(r.uploads.length, 1);
  assert.deepEqual(upload.headers, { 'Content-Type': 'text/html', 'x-upsert': 'false' });
  assert.equal(upload.method, 'PUT');
  assert.ok(upload.signedUrl.includes('?token='));
  assert.ok(upload.objectKey.startsWith(org + '/' + r.uploadId + '/'));
  assert.deepEqual(await (await f.request('reserve', reserveBody)).json(), { ok: true, uploadId: r.uploadId, uploads: r.uploads });
  assert.equal((await f.request('reserve', { ...reserveBody, title: 'Different' })).status, 409);
  const { uploadId: _uploadId, ...complete } = r.completion;
  assert.equal(_uploadId, r.uploadId);
  const first = await f.request('complete', complete);
  assert.equal(first.status, 200);
  const data = await first.json();
  assert.equal(data.ok, true);
  assert.equal(data.versionNo, 1);
  assert.ok(data.itemId && data.versionId);
  assert.equal(data.reviewUrl, '/approvals/' + data.approvalId);
  assert.equal(data.viewerUrl, data.reviewUrl + '/mockup');
  f.stored.clear();
  assert.deepEqual(await (await f.request('complete', complete)).json(), data);
  const conflict = await f.request('complete', { ...complete, title: 'Different' });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, 'idempotency_conflict');
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].p_payload, { htmlKey: upload.objectKey });
});

test('a new version can include both optional screenshots and inherits the spec link', async () => {
  const f = fixture();
  const docUrl = 'https://docs.example.test/spec';
  const r = await f.reserve({ ...reserveBody, approvalId, docUrl, files: [html, desktop, mobile] });
  const complete = await f.request('complete', { ...r.completion, approvalId, clientId: client });
  assert.equal(complete.status, 200);
  const data = await complete.json();
  assert.equal(data.approvalId, approvalId);
  assert.equal(data.itemId, itemId);
  assert.equal(data.versionNo, 2);
  const files = Object.fromEntries(r.uploads.map(upload => [upload.kind, upload.objectKey]));
  assert.deepEqual(f.calls[0].p_payload, { htmlKey: files.html, desktopPngKey: files.desktop_png, mobilePngKey: files.mobile_png, docUrl });
});

test('complete requires every reserved object at its exact key, MIME type and size', async () => {
  const f = fixture();
  const { completion, uploads: [upload, png] } = await f.reserve({ ...reserveBody, files: [html, desktop] });
  const alter = (objectKey: string) => ({ ...completion, files: [{ kind: 'html', objectKey }, completion.files[1]] });
  for (const body of [
    alter(upload.objectKey.replace(org, otherOrg)), alter(upload.objectKey.replace(completion.uploadId, randomUUID())),
    alter(org + '/' + completion.uploadId + '/' + randomUUID() + '.html'),
    { ...completion, uploadId: randomUUID() }, { ...completion, taskId: otherTask }, { ...completion, approvalId },
    { ...completion, files: [completion.files[0]] },
  ]) {
    assert.ok([400, 404].includes((await f.request('complete', body)).status));
  }
  f.stored.delete(png.objectKey);
  assert.equal((await f.request('complete', completion)).status, 400);
  for (const metadata of [{ ...desktop, size: 1 }, { ...desktop, size: maxMockupBytes + 1 }, { ...desktop, contentType: 'text/html' }]) {
    f.stored.set(png.objectKey, metadata);
    assert.equal((await f.request('complete', completion)).status, 400);
  }
  assert.equal(f.calls.length, 0);
  f.stored.set(png.objectKey, desktop);
  assert.equal((await f.request('complete', completion)).status, 200);
});

test('only the bot key that reserved the upload can complete it, even within the same organization', async () => {
  const f = fixture();
  const alternate = 'Bearer seo_bot_other_fixture';
  f.records.bot_api_keys.push({ ...f.records.bot_api_keys[0], id: randomUUID(), key_hash: hashBotKey(alternate.slice(7)) });
  const { completion } = await f.reserve();
  const response = await f.request('complete', completion, alternate);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).code, 'upload_not_found');
  assert.equal(f.calls.length, 0);
  assert.equal((await f.request('complete', completion)).status, 200);
});
