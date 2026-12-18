import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { agencyActor } from '@/lib/gbp-approvals/agency-auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { canWriteApproval } from './permissions';
import { json, sqlStatus, staffContext } from './staff';
import { uuid } from './list';
import { isMockupKey, mockupPageId, mockupPayloadSchema, validMockupFile, type MockupPayload } from './mockup';
import { appendMockupPage, explicitMockupPageTitle, removeMockupPage, reorderMockupPages, retitleMockupPage } from './mockup-pages';
import { mockupRequest } from './mockup-routes';
import { recordMockupPlaceholders } from './mockup-placeholders';
import { mockupStorage, signMockupUpload, verifyMockupUpload } from './mockup-storage';

const id = z.string().regex(uuid);
const target = z.object({ requestId: id, itemId: id, expectedVersionId: id }).strict();
const pageId = z.string().regex(mockupPageId);
const file = z.object({
  name: z.string().min(1).max(255), mime: z.string(), size: z.number(), title: z.string().trim().min(1).max(120),
}).strict();
const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('retitle'), target, pageId, title: z.string().max(200) }).strict(),
  z.object({ action: z.literal('reorder'), target, pageIds: z.array(pageId).min(1).max(8) }).strict(),
  z.object({ action: z.literal('remove'), target, pageId }).strict(),
  z.object({ action: z.literal('reserve-page'), target, file }).strict(),
  z.object({ action: z.literal('append'), target, title: z.string().max(200), htmlKey: z.string() }).strict(),
]);

const dependencies = { agencyActor, createAdminClient };
type Context = NonNullable<Awaited<ReturnType<typeof staffContext>>>;

async function currentPayload(ctx: Context, selection: z.infer<typeof target>) {
  const match = await mockupRequest(ctx, selection.requestId, true);
  if (!match) return { error: json({ error: 'Mockup not found.' }, 404) };
  if (match.archived_at) return { error: json({ error: 'This mockup is archived.' }, 409) };
  const item = await ctx.admin.from('approval_items').select('id,current_version_id')
    .eq('request_id', match.id).eq('organization_id', match.organization_id)
    .eq('id', selection.itemId).eq('item_type', 'mockup').maybeSingle();
  if (item.error || !item.data) return { error: json({ error: 'Mockup not found.' }, 404) };
  if (item.data.current_version_id !== selection.expectedVersionId) {
    return { error: json({ error: 'This review changed. Refresh and try again.' }, 409) };
  }
  const version = await ctx.admin.from('approval_item_versions').select('payload')
    .eq('id', item.data.current_version_id).eq('request_id', match.id).eq('item_id', item.data.id).maybeSingle();
  const payload = mockupPayloadSchema.safeParse(version.data?.payload);
  if (version.error || !payload.success) return { error: json({ error: 'Mockup not found.' }, 404) };
  return { match, payload: payload.data };
}

async function publish(ctx: Context, selection: z.infer<typeof target>, payload: MockupPayload | null, invalid: string) {
  const parsed = mockupPayloadSchema.safeParse(payload);
  if (!payload || !parsed.success) return json({ error: invalid }, 400);
  const saved = await ctx.admin.rpc('post_approval_version', {
    p_actor: ctx.actor, p_request_id: selection.requestId, p_now: new Date().toISOString(),
    p_items: [{ itemId: selection.itemId, expectedVersionId: selection.expectedVersionId, payload: parsed.data }],
  });
  const value = saved.data as { ok?: boolean; code?: string } | null;
  if (saved.error || value?.ok !== true) {
    const code = value?.code;
    return json({
      error: code === 'conflict' ? 'This review changed. Refresh and try again.' : 'Could not save these pages.',
    }, saved.error ? 503 : sqlStatus(code));
  }
  return json({ ok: true, pages: parsed.data.pages ?? [{ id: 'page', title: 'Design' }] });
}

export function createMockupPages(deps = dependencies) {
  return async function POST(request: Request) {
    const ctx = await staffContext(request, deps);
    if (!ctx) return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable) return json({ error: 'Memberships unavailable.' }, 503);
    if (!ctx.members.some(member => canWriteApproval(member.role))) return json({ error: 'Forbidden' }, 403);
    const bot = await ctx.admin.from('approval_bot_actors').select('user_id').eq('user_id', ctx.actor).maybeSingle();
    if (bot.error || bot.data) return json({ error: 'Forbidden' }, 403);
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Choose a page and try again.' }, 400);
    const input = parsed.data;
    const current = await currentPayload(ctx, input.target);
    if ('error' in current) return current.error;
    const { payload } = current;

    if (input.action === 'retitle') {
      return publish(ctx, input.target, retitleMockupPage(payload, input.pageId, input.title), 'Enter a page name.');
    }
    if (input.action === 'reorder') {
      return publish(ctx, input.target, reorderMockupPages(payload, input.pageIds), 'Choose a page and try again.');
    }
    if (input.action === 'remove') {
      return publish(ctx, input.target, removeMockupPage(payload, input.pageId), 'Keep at least one page.');
    }
    if ((payload.pages?.length ?? 1) >= 8) return json({ error: 'Add up to 8 pages.' }, 400);
    if (input.action === 'reserve-page') {
      if (!validMockupFile('htmlKey', input.file.mime, input.file.size, 'page.html') || !explicitMockupPageTitle(input.file.title)) {
        return json({ error: 'Each page must be an HTML file of 20 MB or smaller.' }, 400);
      }
      const objectKey = `${current.match.organization_id}/${payload.htmlKey.split('/')[1]}/${randomUUID()}.html`;
      if (!isMockupKey(objectKey, current.match.organization_id, 'html')) return json({ error: 'That file could not be added.' }, 400);
      const signedUrl = await signMockupUpload(mockupStorage(ctx.admin), objectKey);
      if (!signedUrl) return json({ error: 'That file could not be added.' }, 503);
      return json({ objectKey, signedUrl, title: explicitMockupPageTitle(input.file.title) });
    }
    if (!isMockupKey(input.htmlKey, current.match.organization_id, 'html')) return json({ error: 'That file could not be added.' }, 400);
    const stored = await verifyMockupUpload(mockupStorage(ctx.admin), current.match.organization_id, 'htmlKey', input.htmlKey);
    if (!stored) return json({ error: 'That file could not be added.' }, 400);
    const next = appendMockupPage(payload, { title: input.title, htmlKey: input.htmlKey });
    const saved = await publish(ctx, input.target, next, 'That file could not be added.');
    const added = next?.pages?.at(-1);
    if (saved.ok && added) await recordMockupPlaceholders(ctx.admin, ctx.actor, input.target.requestId, [added]).catch(() => undefined);
    return saved;
  };
}

export const mockupPages = createMockupPages();
