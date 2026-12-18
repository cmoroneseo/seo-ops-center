import { agencyActor } from '@/lib/gbp-approvals/agency-auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { bearerToken, isBotKeyToken } from '@/lib/bots/scope';
import { staffContext, json, sqlStatus, staffLink } from './staff';
import { uuid } from './list';
import { applyCommentSuggestion } from './apply-comment';
import { rowAnchor } from './comment-row';
import { mockupRequest } from './mockup-routes';
import { isMockupKey, mockupBucket, mockupPageHtml, mockupPageId, mockupPayloadSchema, validMockupHtmlDownload } from './mockup';
import { mockupPageComments, mockupVersionRef } from './mockup-pages';
import { mockupCommentAnchor, mockupCommentRow } from './mockup-comment-anchors';
import { visibleComments } from './comment-visibility';
import type { MockupPayload } from './mockup';

function commentOnPage(comment: { mockup_page_id?: string | null }, page: string, payload: MockupPayload | null) {
  if (payload?.pages?.length) return comment.mockup_page_id === page;
  return !comment.mockup_page_id && (page === 'page' || !page);
}

export function createStaffCommentList(dependencies = { agencyActor, createAdminClient }) {
  return async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    const ctx = await staffContext(request, dependencies);
    if (!ctx) return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable) return json({ error: 'Memberships unavailable.' }, 503);
    const { id } = await params;
    const target = await mockupRequest(ctx, id, false);
    const versionId = new URL(request.url).searchParams.get('version');
    if (!target || !versionId || !uuid.test(versionId)) return json({ error: 'Mockup version not found.' }, 404);
    const { admin, actor } = ctx;
    const [bot, version] = await Promise.all([
      admin.from('approval_bot_actors').select('user_id').eq('user_id', actor).maybeSingle(),
      admin.from('approval_item_versions').select('item_id').eq('request_id', id)
        .eq('organization_id', target.organization_id).eq('id', versionId).maybeSingle(),
    ]);
    if (bot.error || bot.data) return json({ error: 'Forbidden' }, 403);
    if (version.error || !version.data) return json({ error: 'Mockup version not found.' }, 404);
    const comments: { id: string; parent_id: string | null; author_kind: string; author_user_id: string | null; deleted_at: string | null; version_id: string; mockup_page_id?: string | null }[] = [];
    const fields = 'id,parent_id,created_at,author_kind,author_user_id,author_name,body,anchor_kind,resolved_at,deleted_at,mockup_viewport,mockup_x_pct,mockup_y_pct,mockup_selector,quote,quote_prefix,quote_suffix,range_start,range_end,mockup_page_id,version_id';
    const page = new URL(request.url).searchParams.get('page');
    if (page !== null && !mockupPageId.test(page)) return json({ error: 'Mockup version not found.' }, 404);
    for (let offset = 0; ; offset += 500) {
      let query = admin.from('approval_comments').select(fields).eq('organization_id', target.organization_id)
        .eq('request_id', id).eq('item_id', version.data.item_id);
      if (!page) query = query.eq('version_id', versionId);
      const result = await query.order('created_at').order('id').range(offset, offset + 499);
      if (result.error) return json({ error: 'Comments could not be loaded.' }, 503);
      comments.push(...result.data);
      if (result.data.length < 500) break;
    }
    const visible = visibleComments(comments, actor);
    if (!page) return json({ comments: visible });
    const history: { id: string; version_no: number; payload: unknown }[] = [];
    for (let offset = 0; ; offset += 500) {
      const result = await admin.from('approval_item_versions').select('id,version_no,payload')
        .eq('request_id', id).eq('organization_id', target.organization_id).eq('item_id', version.data.item_id)
        .order('version_no').order('id').range(offset, offset + 499);
      if (result.error) return json({ error: 'Comments could not be loaded.' }, 503);
      history.push(...result.data);
      if (result.data.length < 500) break;
    }
    const versions = history.flatMap(row => {
      const ref = mockupVersionRef(row.id, Number(row.version_no), row.payload);
      return ref ? [ref] : [];
    });
    const selected = versions.find(entry => entry.id === versionId);
    if (!selected) return json({ comments: visible.filter(comment => comment.version_id === versionId && commentOnPage(comment, page, null)) });
    return json({ comments: mockupPageComments(visible, versions, selected, page) });
  };
}

export function createStaffComment(dependencies = { agencyActor, createAdminClient }) {
  return staffLink(async (request, { params }) => {
    const ctx = await staffContext(request, dependencies);
    if (!ctx) return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable) return json({ error: 'Memberships unavailable.' }, 503);
    const { id } = await params;
    const target = await mockupRequest(ctx, id, true);
    if (!target) return json({ error: 'Mockup not found.' }, 404);
    if (target.archived_at) return json({ error: 'This mockup is archived.' }, 409);
    const input = await request.json().catch(() => null);
    if (typeof input?.versionId !== 'string' || !uuid.test(input.versionId)
      || typeof input.body !== 'string' || !input.body.trim() || input.body.length > 4000 || input.body.includes('\0')) {
      return json({ error: 'Enter a comment of up to 4,000 characters.' }, 400);
    }
    const anchor = input.anchor === undefined ? undefined : mockupCommentAnchor.safeParse(input.anchor);
    if (anchor && !anchor.success) return json({ error: 'Invalid mockup anchor.' }, 400);
    const pageId = input.pageId === undefined || input.pageId === null ? null : input.pageId;
    if (pageId !== null && (typeof pageId !== 'string' || !mockupPageId.test(pageId))) return json({ error: 'Invalid mockup anchor.' }, 400);
    const { admin, actor } = ctx;
    const [version, profile, bot] = await Promise.all([
      admin.from('approval_item_versions').select('item_id,payload').eq('id', input.versionId)
        .eq('request_id', id).eq('organization_id', target.organization_id).maybeSingle(),
      admin.from('users').select('full_name').eq('id', actor).maybeSingle(),
      admin.from('approval_bot_actors').select('user_id').eq('user_id', actor).maybeSingle(),
    ]);
    if (bot.error || bot.data) return json({ error: 'Forbidden' }, 403);
    if (!version.data || version.error) return json({ error: 'Mockup version not found.' }, 404);
    const parsedPayload = mockupPayloadSchema.safeParse(version.data.payload);
    const page = parsedPayload.success ? mockupPageHtml(parsedPayload.data, typeof pageId === 'string' ? pageId : null) : null;
    const multi = !!parsedPayload.success && !!parsedPayload.data.pages?.length;
    if (!parsedPayload.success || (multi ? !page : pageId !== null && pageId !== 'page')) {
      return json({ error: 'Invalid mockup anchor.' }, 400);
    }
    const storedPageId = parsedPayload.success && parsedPayload.data.pages?.length ? page?.id ?? null : null;
    let source: string | undefined;
    if (anchor?.data.kind === 'highlight') {
      const htmlKey = page?.htmlKey ?? (parsedPayload.success ? parsedPayload.data.htmlKey : '');
      if (!parsedPayload.success || !isMockupKey(htmlKey, target.organization_id, 'html')) {
        return json({ error: 'Mockup HTML is unavailable.' }, 409);
      }
      const { data, error } = await admin.storage.from(mockupBucket).download(htmlKey);
      if (error || !data || !validMockupHtmlDownload(data)) {
        return json({ error: 'Mockup HTML is unavailable.' }, 409);
      }
      source = await data.text();
    }
    const row = mockupCommentRow(anchor?.data, source);
    if (!row) return json({ error: 'This quote does not match the selected mockup version.' }, 409);
    const added = await admin.from('approval_comments').insert({
      organization_id: target.organization_id, request_id: id, item_id: version.data.item_id, version_id: input.versionId,
      author_kind: 'staff', author_user_id: actor, author_name: profile.data?.full_name?.trim().slice(0, 120) || 'Staff reviewer',
      ...row, mockup_page_id: storedPageId, body: input.body.trim(),
    }).select('id').single();
    return added.error ? json({ error: 'Comment could not be saved.' }, 400) : json({ ok: true, id: added.data.id }, 201);
  });
}
export function createCommentAction(dependencies = { agencyActor, createAdminClient }) {
  return async (request: Request, context: {
    params: Promise<{
      id: string;
      commentId: string;
    }>;
  }) => {
    if (isBotKeyToken(bearerToken(request.headers.get('authorization'))))
      return json({ error: 'Forbidden' }, 403);
    const ctx = await staffContext(request, dependencies);
    if (!ctx)
      return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable)
      return json({ error: 'Memberships unavailable.' }, 503);
    const { id, commentId } = await context.params;
    if (!uuid.test(id) || !uuid.test(commentId))
      return json({ error: 'Invalid comment.' }, 400);
    const { admin, actor, members } = ctx;
    const comment = await admin.from('approval_comments').select('*').eq('id', commentId).eq('request_id', id).in('organization_id', members.map(member => member.organization_id)).maybeSingle();
    const c = comment.data;
    if (comment.error || !c)
      return json({ error: 'Comment not found.' }, 404);
    if (!members.some(member => member.organization_id === c.organization_id && ['owner', 'admin', 'member'].includes(member.role)))
      return json({ error: 'Forbidden' }, 403);
    const botActor = await admin.from('approval_bot_actors').select('user_id').eq('user_id', actor).maybeSingle();
    if (botActor.error || botActor.data)
      return json({ error: 'Forbidden' }, 403);
    const body = await request.json().catch(() => null);
    if (!body || !['accept', 'decline', 'resolve', 'reopen', 'reply', 'download', 'delete'].includes(body.action))
      return json({ error: 'Invalid action.' }, 400);
    const mockup = await mockupRequest(ctx, id, true);
    if (mockup && mockup.archived_at) return json({ error: 'This mockup is archived.' }, 409);
    if (body.action === 'delete') {
      // Author only (migration 157 enforces the same rule): never a client
      // comment, never someone else's. Works for mockup threads and replies.
      if (c.author_kind !== 'staff' || c.author_user_id !== actor)
        return json({ error: 'You can only delete your own comments.', code: 'forbidden' }, 403);
      const deleted = await admin.rpc('delete_approval_comment', { p_actor: actor, p_comment_id: commentId, p_now: new Date().toISOString() });
      if (deleted.error || !deleted.data?.ok)
        return json({ error: 'The comment could not be deleted.', code: deleted.data?.code }, sqlStatus(deleted.data?.code));
      return json({ ok: true });
    }
    if (c.deleted_at) return json({ error: 'This comment was deleted.', code: 'not_found' }, 404);
    if (mockup && (c.parent_id || !['resolve', 'reopen', 'reply'].includes(body.action))) {
      return json({ error: 'Invalid mockup thread action.' }, 400);
    }
    const args: Record<string, unknown> = { p_actor: actor, p_comment_id: commentId, p_now: new Date().toISOString() };
    if (body.action === 'download') {
      if (!c.suggested_image_key || !c.suggested_image_key.startsWith(`gbp-approvals/${id}/`))
        return json({ error: 'Image not found.' }, 404);
      const signed = await admin.storage.from('gbp-approval-uploads').createSignedUrl(c.suggested_image_key, 300, { download: true });
      return signed.error ? json({ error: 'Download unavailable.' }, 400) : json({ url: signed.data.signedUrl });
    }
    if (body.action === 'reply') {
      if (c.parent_id || typeof body.reply !== 'string' || !body.reply.trim() || body.reply.length > 2000 || body.reply.includes('\0'))
        return json({ error: 'Enter a reply up to 2000 characters.' }, 400);
      const profile = mockup ? await admin.from('users').select('full_name').eq('id', actor).maybeSingle() : null;
      const authorName = mockup ? profile?.data?.full_name?.trim().slice(0, 120) || 'Staff reviewer' : 'Marketing Empire Group';
      const reply = await admin.from('approval_comments').insert({ organization_id: c.organization_id, request_id: id, item_id: c.item_id, version_id: c.version_id, parent_id: c.id, author_kind: 'staff', author_user_id: actor, author_name: authorName, anchor_kind: 'page', body: body.reply.trim() });
      return reply.error ? json({ error: 'Reply could not be saved.' }, 400) : json({ ok: true });
    }
    if (body.action === 'accept') {
      if (!c.suggested_text && !c.suggested_image_key)
        return json({ error: 'No suggestion to accept.' }, 400);
      const item = await admin.from('approval_items').select('current_version_id').eq('id', c.item_id).eq('request_id', id).maybeSingle();
      const version = await admin.from('approval_item_versions').select('*').eq('id', item.data?.current_version_id).eq('item_id', c.item_id).maybeSingle();
      if (!version.data)
        return json({ error: 'Draft unavailable.' }, 400);
      try {
        const normalized = applyCommentSuggestion(version.data.payload.body, version.data.outline, rowAnchor(c), c.suggested_text, c.suggested_image_key);
        args.p_payload = { ...version.data.payload, body: normalized.body };
        args.p_photo = c.pin_target === 'mockup' ? c.suggested_image_key : version.data.photo_path;
        args.p_outline = normalized.outline;
        args.p_expected_version_id = version.data.id;
      }
      catch (cause) {
        return json({ error: cause instanceof Error ? cause.message : 'Suggestion could not be applied.' }, 409);
      }
    }
    if (body.action === 'decline') {
      if (body.reply != null && (typeof body.reply !== 'string' || body.reply.length > 2000))
        return json({ error: 'Reply must be up to 2000 characters.' }, 400);
      args.p_reply = body.reply || null;
    }
    const names: Record<string, string> = { accept: 'accept_approval_suggestion', decline: 'decline_approval_suggestion', resolve: 'resolve_approval_comment', reopen: 'reopen_approval_comment' };
    const result = await admin.rpc(names[body.action], args);
    if (result.error || !result.data?.ok)
      return json({ error: 'The comment could not be updated.', code: result.data?.code }, sqlStatus(result.data?.code));
    return json(result.data);
  };
}
