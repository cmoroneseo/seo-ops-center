import assert from 'node:assert/strict';
import test from 'node:test';
import type { createAdminClient } from '@/lib/supabase/admin';
import { createMockupPages } from './mockup-page-routes';
import { mockupPayloadFromUploads } from './mockup';
import { org, owner } from './test-database';

const requestId = 'a6dfdebf-c2b1-4585-935f-8e58df301fb0';
const itemId = 'dc75ce96-1769-4ee5-a16e-bf1d4a5c32a6';
const versionId = 'fca1a44a-5e1b-43df-8868-6a98808962d2';
const thirdId = '0b6d0a8e-4f3a-4a1e-9c1a-6e5d4c3b2a10';
const folder = `${org}/${requestId}`;
const htmlKey = `${folder}/${itemId}.html`;
const secondKey = `${folder}/${versionId}.html`;
const payload = mockupPayloadFromUploads([
  { title: 'Overview', htmlKey },
  { title: 'Details', htmlKey: secondKey },
]);
const target = { requestId, itemId, expectedVersionId: versionId };

function fake(role = 'member') {
  let current = versionId;
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const stored = new Map([[htmlKey, { contentType: 'text/html', size: 100 }], [secondKey, { contentType: 'text/html', size: 80 }]]);
  const admin = {
    from(table: string) {
      const rows = table === 'organization_members' ? [{ organization_id: org, role, user_id: owner }]
        : table === 'approval_bot_actors' ? []
        : table === 'approval_requests' ? [{ id: requestId, organization_id: org, item_type: 'mockup', archived_at: null }]
        : table === 'approval_items' ? [{ id: itemId, request_id: requestId, organization_id: org, item_type: 'mockup', current_version_id: current }]
        : table === 'approval_item_versions' ? [{ id: current, item_id: itemId, request_id: requestId, payload }]
        : [];
      let candidates = rows.map(row => ({ ...row }));
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          candidates = candidates.filter(row => row[column as keyof typeof row] === value);
          if (table === 'organization_members') return Promise.resolve({ data: candidates });
          return query;
        },
        in: (column: string, values: unknown[]) => {
          candidates = candidates.filter(row => values.includes(row[column as keyof typeof row]));
          return query;
        },
        maybeSingle: async () => ({ data: candidates[0] ?? null }),
      };
      return query;
    },
    storage: { from: () => ({
      createSignedUploadUrl: async (key: string) => ({ data: { signedUrl: `https://upload.test/${key}` } }),
      info: async (key: string) => ({ data: stored.get(key) }),
    }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      current = thirdId;
      return { data: { ok: true } };
    },
  } as unknown as ReturnType<typeof createAdminClient>;
  return { deps: { agencyActor: async () => owner, createAdminClient: () => admin }, calls, stored, setCurrent: (id: string) => { current = id; } };
}

const post = (deps: ReturnType<typeof fake>['deps'], body: object) => createMockupPages(deps)(new Request('https://agency.test/pages', {
  method: 'POST', body: JSON.stringify(body),
}));

test('staff can rename, reorder, append, and remove a page without changing page ids', async () => {
  const fixture = fake();
  const renamed = await post(fixture.deps, { action: 'retitle', target, pageId: 'page', title: 'San Diego HR Hub' });
  assert.equal(renamed.status, 200);
  const saved = fixture.calls[0].args.p_items as { payload: { htmlKey: string; pages: { id: string; title: string; htmlKey: string }[] } }[];
  assert.deepEqual(saved[0].payload.pages.map(page => [page.id, page.title]), [['page', 'San Diego HR Hub'], ['page-2', 'Details']]);
  assert.equal(saved[0].payload.pages[0].htmlKey, htmlKey);

  fixture.calls.length = 0;
  fixture.setCurrent(versionId);
  const order = await post(fixture.deps, { action: 'reorder', target, pageIds: ['page-2', 'page'] });
  assert.equal(order.status, 200);
  const reordered = (fixture.calls[0].args.p_items as { payload: { htmlKey: string; pages: { id: string }[] } }[])[0].payload;
  assert.deepEqual(reordered.pages.map(page => page.id), ['page-2', 'page']);
  assert.equal(reordered.htmlKey, secondKey);

  fixture.calls.length = 0;
  fixture.setCurrent(versionId);
  const reserved = await post(fixture.deps, {
    action: 'reserve-page', target, file: { name: 'contact.html', mime: 'text/html', size: 120, title: 'Contact' },
  });
  assert.equal(reserved.status, 200);
  const upload = await reserved.json() as { objectKey: string; signedUrl: string };
  assert.match(upload.objectKey, new RegExp(`^${folder}/[0-9a-f-]{36}\\.html$`));
  fixture.stored.set(upload.objectKey, { contentType: 'text/html', size: 120 });
  const appended = await post(fixture.deps, { action: 'append', target, title: 'Contact', htmlKey: upload.objectKey });
  assert.equal(appended.status, 200);
  const pages = (fixture.calls[0].args.p_items as { payload: { pages: { id: string; title: string }[] } }[])[0].payload.pages;
  assert.deepEqual(pages.map(page => [page.id, page.title]), [['page', 'Overview'], ['page-2', 'Details'], ['page-3', 'Contact']]);

  fixture.calls.length = 0;
  fixture.setCurrent(versionId);
  assert.equal((await post(fixture.deps, { action: 'remove', target, pageId: 'page-2' })).status, 200);
  assert.deepEqual((fixture.calls[0].args.p_items as { payload: { pages: { id: string }[] } }[])[0].payload.pages.map(page => page.id), ['page']);
  fixture.setCurrent(versionId);
  const only = { ...payload, pages: [payload.pages![0]], htmlKey: payload.pages![0].htmlKey };
  void only;
  assert.equal((await post(fake('viewer').deps, { action: 'retitle', target, pageId: 'page', title: 'Nope' })).status, 403);
  const stale = fake();
  stale.setCurrent(thirdId);
  assert.equal((await post(stale.deps, { action: 'retitle', target, pageId: 'page', title: 'Late' })).status, 409);
  assert.equal((await post(fake().deps, { action: 'retitle', target, pageId: 'page', title: '   ' })).status, 400);
});
