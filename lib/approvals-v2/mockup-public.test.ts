import assert from 'node:assert/strict';
import test from 'node:test';
import { hashToken } from '@/lib/approvals/token';
import { createPublicMockupComments } from './mockup-public';
import { renderMockupViewer } from './mockup-viewer';

const token = 'public-review-token-value-32';
const org = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const itemId = '33333333-3333-4333-8333-333333333333';
const versionId = '44444444-4444-4444-8444-444444444444';
const htmlKey = `${org}/${requestId}/${itemId}.html`;

test('public mockup comments omit soft-deleted rows', async () => {
  const filters: { method: string; column: string; value: unknown }[] = [];
  const scope = { request_id: requestId, item_id: itemId, version_id: versionId };
  const comments = [
    { ...scope, id: 'live', parent_id: null, body: 'Keep this note', author_kind: 'client', mockup_page_id: 'page', deleted_at: null, created_at: '2026-12-01T00:00:00Z' },
    { ...scope, id: 'gone', parent_id: null, body: 'Removed note', author_kind: 'client', mockup_page_id: 'page', deleted_at: '2026-12-02T00:00:00Z', created_at: '2026-12-01T00:01:00Z' },
    { ...scope, id: 'gone-reply', parent_id: 'live', body: 'Removed reply', author_kind: 'client', mockup_page_id: 'page', deleted_at: '2026-12-02T00:02:00Z', created_at: '2026-12-01T00:02:00Z' },
    { ...scope, id: 'staff', parent_id: null, body: 'Staff only', author_kind: 'staff', mockup_page_id: 'page', deleted_at: null, created_at: '2026-12-01T00:03:00Z' },
  ];
  const tables: Record<string, Record<string, unknown>> = {
    approval_links: { id: 'link', request_id: requestId, revoked_at: null, expires_at: '2099-01-01T00:00:00.000Z', token_hash: hashToken(token) },
    approval_requests: { id: requestId, organization_id: org, item_type: 'mockup', stage: 'sent', archived_at: null },
    approval_items: { id: itemId, request_id: requestId, released_version_id: versionId, item_type: 'mockup' },
    approval_item_versions: {
      id: versionId, request_id: requestId,
      payload: { htmlKey, pages: [{ id: 'page', title: 'Overview', htmlKey }] },
    },
  };
  const admin = {
    from(table: string) {
      let rows: Record<string, unknown>[] = table === 'approval_comments'
        ? comments.map(row => ({ ...row }))
        : tables[table] ? [{ ...tables[table] }] : [];
      const query: Record<string, unknown> = {};
      const chain = () => query;
      query.select = chain;
      query.order = chain;
      query.eq = (column: string, value: unknown) => {
        filters.push({ method: 'eq', column, value });
        rows = rows.filter(row => row[column] === value);
        return query;
      };
      query.is = (column: string, value: unknown) => {
        filters.push({ method: 'is', column, value });
        rows = rows.filter(row => row[column] === value);
        return query;
      };
      query.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      return query;
    },
  };
  const handler = createPublicMockupComments({ createAdminClient: () => admin as never });
  const response = await handler(new Request(`https://review.test/api/public/approvals/${token}/mockup/comments?page=page`), {
    params: Promise.resolve({ token }),
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { comments: { id: string; body: string }[] };
  assert.deepEqual(body.comments.map(comment => comment.id), ['live']);
  assert.doesNotMatch(JSON.stringify(body), /Removed note|Removed reply|Staff only/);
  assert.ok(filters.some(filter => filter.method === 'is' && filter.column === 'deleted_at' && filter.value === null));
});

test('the client viewer stays light while staff keeps dark-mode color tokens', () => {
  const html = '<p>Hello</p>';
  const review = { versionId, canWrite: true };
  const client = renderMockupViewer({ html, nonce: 'nonce', review: { ...review, client: true, pageId: 'page' } });
  assert.match(client, /<html lang="en" class="client-light">/);
  assert.match(client, /#F6F6F3/);
  assert.match(client, /#104CFA/);
  assert.match(client, /Click anywhere on the page to place a pin/);
  assert.doesNotMatch(client, /Click the mockup to place a pin/);
  assert.match(client, /html, body \{ height: 100%; \}/);
  assert.doesNotMatch(client, /height:\s*100dvh/);
  const staff = renderMockupViewer({ html, nonce: 'nonce', review });
  assert.match(staff, /<html lang="en">/);
  assert.doesNotMatch(staff, /<html lang="en" class="client-light">/);
  assert.match(staff, /color-scheme: light dark/);
  assert.match(staff, /light-dark\(/);
});
