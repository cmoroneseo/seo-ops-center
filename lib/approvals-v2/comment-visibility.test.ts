import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleComments } from './comment-visibility';
import { createStaffDetail } from './detail';

const me = '360c97ac-54fc-41fb-b660-0566d63c2e1b';
const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, parent_id: null as string | null, author_kind: 'staff', author_user_id: me, author_name: 'Me', body: 'Body ' + id,
  quote: 'Quoted ' + id, suggested_text: null, deleted_at: null as string | null, deleted_by: null as string | null, ...extra,
});

test('deleted replies vanish, deleted threads vanish unless replies remain, and placeholders carry no content', () => {
  const rows = [
    row('kept'),
    row('gone', { deleted_at: '2026-11-30T00:00:00Z', deleted_by: me }),
    row('gone-reply', { parent_id: 'kept', deleted_at: '2026-11-30T00:00:00Z', deleted_by: me }),
    row('placeholder', { deleted_at: '2026-11-30T00:00:00Z', deleted_by: me }),
    row('live-reply', { parent_id: 'placeholder', author_user_id: other, author_name: 'Other' }),
    row('only-dead-replies', { deleted_at: '2026-11-30T00:00:00Z', deleted_by: me }),
    row('dead-reply', { parent_id: 'only-dead-replies', deleted_at: '2026-11-30T00:00:00Z', deleted_by: me }),
    row('client', { author_kind: 'client', author_user_id: me }),
  ];
  const shown = visibleComments(rows, me);
  assert.deepEqual(shown.map(c => c.id), ['kept', 'placeholder', 'live-reply', 'client']);
  const placeholder = shown.find(c => c.id === 'placeholder')!;
  assert.deepEqual({ body: placeholder.body, quote: placeholder.quote, deleted: placeholder.deleted, mine: placeholder.mine }, { body: '', quote: null, deleted: true, mine: false });
  assert.deepEqual(shown.map(c => [c.id, c.mine]), [['kept', true], ['placeholder', false], ['live-reply', false], ['client', false]]);
  assert.doesNotMatch(JSON.stringify(shown), /deleted_at|deleted_by|author_user_id|Body placeholder|Quoted placeholder|Body gone/);
});

function staffDetailAdmin(comments: Record<string, unknown>[]) {
  const data: Record<string, unknown> = {
    organization_members: [{ organization_id: 'org', role: 'member' }],
    approval_requests: { id: 'req', organization_id: 'org', item_type: 'mockup', clients: null },
    approval_items: [], approval_item_versions: [], approval_responses: [], approval_questions: [], approval_events: [],
    approval_links: null, approval_comments: comments, approval_upload_reservations: [], approval_staff_reviews: [], approval_bot_actors: null,
  };
  return {
    from(table: string) {
      const rows = data[table];
      const result = { data: rows, error: null };
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'order', 'limit', 'lt']) chain[method] = () => chain;
      chain.maybeSingle = async () => ({ data: Array.isArray(rows) ? rows[0] ?? null : rows, error: null });
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
      return chain;
    },
  };
}

test('the internal review page data hides deleted comments and marks only my own as deletable', async () => {
  const comments = [
    row('mine'), row('theirs', { author_user_id: other }),
    row('gone', { deleted_at: '2026-11-30T00:00:00Z', deleted_by: me }),
  ].map(c => ({ ...c, item_id: 'item', version_id: 'v', resolved_in_version_id: null, suggested_image_key: null }));
  const GET = createStaffDetail({
    agencyActor: async () => me,
    createAdminClient: (() => staffDetailAdmin(comments)) as never,
    signApprovalPhoto: async () => null,
  } as never);
  const response = await GET(new Request('https://agency.test'), { params: Promise.resolve({ id: 'a6dfdebf-c2b1-4585-935f-8e58df301fb0' }) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.comments.map((c: { id: string; mine: boolean }) => [c.id, c.mine]), [['mine', true], ['theirs', false]]);
  assert.doesNotMatch(JSON.stringify(body.comments), /Body gone|deleted_at|deleted_by/);
});
