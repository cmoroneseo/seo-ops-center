import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { agencyActor } from '@/lib/gbp-approvals/agency-auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { staffContext, json, sqlStatus } from './staff';
import { canWriteApproval } from './permissions';
import { uuid } from './list';
import { isMockupKey, mockupFileKeys, mockupFiles, mockupPageTitle, mockupPayloadSchema, validMockupFile } from './mockup';
import { placeholderPages, recordMockupPlaceholders } from './mockup-placeholders';
import { mockupStorage, newMockupObjectKey, signMockupUpload, verifyMockupUpload } from './mockup-storage';

const id = z.string().regex(uuid);
const target = z.union([
  z.object({ clientId: id, taskId: id, title: z.string().trim().min(1).max(200) }).strict(),
  z.object({ requestId: id, itemId: id, expectedVersionId: id }).strict(),
]);
const file = z.object({ name: z.string().min(1).max(255), mime: z.string(), size: z.number() }).strict();
const pageFile = file.extend({ title: z.string().trim().min(1).max(120) }).strict();
const upload = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('reserve'), target,
    files: z.union([
      z.object({ htmlKey: file, desktopPngKey: file.optional(), mobilePngKey: file.optional() }).strict(),
      z.object({ pages: z.array(pageFile).min(1).max(8) }).strict(),
    ]),
  }).strict(),
  z.object({
    action: z.literal('complete'), target, payload: mockupPayloadSchema,
  }).strict(),
]);

const dependencies = { agencyActor, createAdminClient };
type Context = NonNullable<Awaited<ReturnType<typeof staffContext>>>;

export async function mockupRequest(ctx: Context, requestId: string, write: boolean) {
  const orgs = ctx.members.filter(member => !write || canWriteApproval(member.role)).map(member => member.organization_id);
  if (!uuid.test(requestId) || !orgs.length) return null;
  const result = await ctx.admin.from('approval_requests')
    .select('id,organization_id,archived_at')
    .eq('id', requestId).eq('item_type', 'mockup').in('organization_id', orgs).maybeSingle();
  return result.error ? null : result.data;
}

export function createMockupUpload(deps = dependencies) {
  return async function POST(request: Request) {
    const ctx = await staffContext(request, deps);
    if (!ctx) return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable) return json({ error: 'Memberships unavailable.' }, 503);
    if (!ctx.members.some(member => canWriteApproval(member.role))) return json({ error: 'Forbidden' }, 403);
    const bot = await ctx.admin.from('approval_bot_actors').select('user_id').eq('user_id', ctx.actor).maybeSingle();
    if (bot.error || bot.data) return json({ error: 'Forbidden' }, 403);
    const parsed = upload.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Choose a valid task and HTML file. Spec links must use HTTPS.' }, 400);
    const input = parsed.data;
    const selection = input.target;
    let orgId: string;
    if ('requestId' in selection) {
      const match = await mockupRequest(ctx, selection.requestId, true);
      if (!match) return json({ error: 'Mockup not found.' }, 404);
      if (match.archived_at) return json({ error: 'This mockup is archived.' }, 409);
      orgId = match.organization_id;
      const item = await ctx.admin.from('approval_items').select('id,current_version_id').eq('request_id', match.id)
        .eq('organization_id', orgId).eq('id', selection.itemId).eq('item_type', 'mockup').maybeSingle();
      if (item.error || !item.data) return json({ error: 'Mockup item not found.' }, 404);
      if (input.action === 'reserve' && item.data.current_version_id !== selection.expectedVersionId) {
        return json({ error: 'A newer version is available. Refresh and try again.' }, 409);
      }
    } else {
      const task = await ctx.admin.from('tasks').select('organization_id').eq('id', selection.taskId)
        .eq('client_id', selection.clientId).maybeSingle();
      const taskOrg = task.data?.organization_id;
      if (task.error || !taskOrg || !canWriteApproval(ctx.members.find(member => member.organization_id === taskOrg)?.role)) {
        return json({ error: 'Choose a task in this client’s organization.' }, 404);
      }
      orgId = taskOrg;
    }

    const storage = mockupStorage(ctx.admin);
    if (input.action === 'reserve') {
      const uploadId = randomUUID();
      const files = input.files;
      if ('pages' in files) {
        if (files.pages.some(details => !validMockupFile('htmlKey', details.mime, details.size, details.name))) {
          return json({ error: 'Each page must be an HTML file of 20 MB or smaller.' }, 400);
        }
        const uploads = await Promise.all(files.pages.map(async (details, index) => {
          const objectKey = newMockupObjectKey(orgId, uploadId, 'htmlKey');
          return {
            slot: 'htmlKey' as const, index, title: mockupPageTitle(details.title), objectKey,
            signedUrl: await signMockupUpload(storage, objectKey),
          };
        }));
        if (uploads.some(entry => !entry.signedUrl)) return json({ error: 'Upload could not be reserved.' }, 503);
        return json({ uploads });
      }
      for (const slot of mockupFileKeys) {
        const details = files[slot];
        if (details && !validMockupFile(slot, details.mime, details.size, details.name)) {
          return json({ error: `${mockupFiles[slot].label} must use the expected format and be 20 MB or smaller.` }, 400);
        }
      }
      const signed = await Promise.all(mockupFileKeys.map(async slot => {
        if (!files[slot]) return null;
        const objectKey = newMockupObjectKey(orgId, uploadId, slot);
        return { slot, objectKey, signedUrl: await signMockupUpload(storage, objectKey) };
      }));
      if (signed.some(entry => entry && !entry.signedUrl)) return json({ error: 'Upload could not be reserved.' }, 503);
      return json({ uploads: signed.filter(entry => entry !== null) });
    }

    const { payload } = input;
    const htmlKeys = [...new Set([payload.htmlKey, ...(payload.pages ?? []).map(page => page.htmlKey)])];
    const keys = [
      ...htmlKeys.map(key => ({ slot: 'htmlKey' as const, key })),
      ...mockupFileKeys.filter(slot => slot !== 'htmlKey').flatMap(slot => payload[slot] ? [{ slot, key: payload[slot] }] : []),
    ];
    if (keys.some(({ slot, key }) => !isMockupKey(key, orgId, mockupFiles[slot].extension))) {
      return json({ error: 'Upload is outside this organization.' }, 400);
    }
    const valid = await Promise.all(keys.map(({ slot, key }) => verifyMockupUpload(storage, orgId, slot, key)));
    if (valid.some(value => !value)) return json({ error: 'An upload is missing or has an invalid file type or size.' }, 400);

    let requestId: string;
    if ('requestId' in selection) {
      requestId = selection.requestId;
      const { data, error } = await ctx.admin.rpc('post_approval_version', {
        p_actor: ctx.actor, p_request_id: requestId, p_now: new Date().toISOString(),
        p_items: [{ itemId: selection.itemId, expectedVersionId: selection.expectedVersionId, payload }],
      });
      if (error || data?.ok !== true) {
        return json({ error: data?.code === 'conflict' ? 'A newer version is available. Refresh and try again.' : 'The mockup version could not be saved.' },
          error ? 503 : sqlStatus(data?.code));
      }
    } else {
      const { data, error } = await ctx.admin.rpc('create_approval_request', {
        p_actor: ctx.actor, p_organization_id: orgId, p_client_id: selection.clientId, p_task_id: selection.taskId,
        p_item_type: 'mockup', p_title: selection.title, p_due_at: null, p_questions: [],
        p_items: [{ position: 1, payload }],
        p_idempotency_key: `mockup:${payload.htmlKey.split('/')[1]}`,
        p_request_hash: createHash('sha256').update(JSON.stringify([ctx.actor, selection, payload])).digest('hex'),
      });
      if (error || data?.ok !== true) return json({ error: 'The mockup could not be saved.' }, error ? 503 : sqlStatus(data?.code));
      requestId = data.requestId;
    }
    await recordMockupPlaceholders(ctx.admin, ctx.actor, requestId, placeholderPages(payload)).catch(() => undefined);
    return json({ requestId });
  };
}

export const mockupUpload = createMockupUpload();
