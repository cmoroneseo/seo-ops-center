import { randomBytes } from 'node:crypto';
import { hashToken } from '@/lib/approvals/token';
import { PUBLIC_REVIEW_HEADERS } from '@/lib/gbp-approvals/public-view';
import { createAdminClient } from '@/lib/supabase/admin';
import { mockupCommentAnchor, mockupCommentRow } from './mockup-comment-anchors';
import { isMockupKey, mockupBucket, mockupPageHtml, mockupPageId, mockupPages, mockupPayloadSchema, validMockupHtmlDownload } from './mockup';
import { loadMockupPageTexts, mockupPageComments, mockupVersionRef } from './mockup-pages';
import { uuid } from './list';
import { mockupViewerCsp, renderMockupViewer } from './mockup-viewer';
import { json, sqlStatus } from './staff';

type Admin = ReturnType<typeof createAdminClient>;

async function activeMockup(admin: Admin, token: string) {
  if (token.length < 20 || token.length > 500) return null;
  const link = await admin.from('approval_links').select('id, request_id, revoked_at, expires_at')
    .eq('token_hash', hashToken(token)).maybeSingle();
  if (link.error || !link.data) return null;
  const now = new Date().toISOString();
  if (link.data.revoked_at || link.data.expires_at <= now) return null;
  const request = await admin.from('approval_requests').select('id, organization_id, item_type, stage, archived_at')
    .eq('id', link.data.request_id).maybeSingle();
  if (request.error || !request.data || request.data.item_type !== 'mockup' || request.data.stage !== 'sent' || request.data.archived_at) return null;
  const item = await admin.from('approval_items').select('id, released_version_id, status')
    .eq('request_id', request.data.id).eq('item_type', 'mockup').maybeSingle();
  if (item.error || !item.data?.released_version_id) return null;
  const version = await admin.from('approval_item_versions').select('id, version_no, payload')
    .eq('id', item.data.released_version_id).eq('request_id', request.data.id).maybeSingle();
  const payload = mockupPayloadSchema.safeParse(version.data?.payload);
  if (version.error || !version.data || !payload.success) return null;
  return { admin, token, hash: hashToken(token), request: request.data, item: item.data, version: version.data, payload: payload.data };
}

export function createPublicMockupViewer(deps = { createAdminClient }) {
  return async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
    const nonce = randomBytes(18).toString('base64');
    const headers = {
      'Content-Security-Policy': mockupViewerCsp(nonce),
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    };
    const fail = (status: number, message: string) => new Response(message, {
      status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
    });
    const { token } = await context.params;
    const pageUrl = new URL(request.url);
    const pageId = pageUrl.searchParams.get('page');
    const focus = pageUrl.searchParams.get('focus');
    if (pageId !== null && !mockupPageId.test(pageId)) return fail(404, 'Page not found.');
    if (focus !== null && !uuid.test(focus)) return fail(404, 'Page not found.');
    try {
      const found = await activeMockup(deps.createAdminClient(), token);
      if (!found) return fail(404, 'This review link is no longer available.');
      const page = mockupPageHtml(found.payload, pageId);
      if (!page || !isMockupKey(page.htmlKey, found.request.organization_id, 'html')) return fail(404, 'Page not found.');
      const storage = found.admin.storage.from(mockupBucket);
      const download = await storage.download(page.htmlKey);
      const html = !download.error && validMockupHtmlDownload(download.data) ? await download.data.text() : null;
      const pageTexts = await loadMockupPageTexts(found.payload, found.request.organization_id, { id: page.id, html }, async key => {
        const file = await storage.download(key);
        return !file.error && validMockupHtmlDownload(file.data) ? file.data.text() : null;
      });
      return new Response(renderMockupViewer({
        html, nonce,
        review: {
          versionId: found.version.id,
          canWrite: !!html,
          client: true,
          pageId: page.id,
          endpoint: `/api/public/approvals/${encodeURIComponent(token)}/mockup/comments`,
          questionsUrl: `/api/public/approvals/${encodeURIComponent(token)}/questions`,
          pages: mockupPages(found.payload).map(entry => ({ id: entry.id, title: entry.title })),
          pageTexts,
          ...(focus ? { focus } : {}),
          locked: found.item.status === 'approved',
        },
      }), { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    } catch {
      return fail(404, 'This review link is no longer available.');
    }
  };
}

export function createPublicMockupComments(deps = { createAdminClient }) {
  return async function route(request: Request, context: { params: Promise<{ token: string }> }) {
    const { token } = await context.params;
    const fail = (status: number, message: string) => json({ error: message }, status);
    try {
      const found = await activeMockup(deps.createAdminClient(), token);
      if (!found) return fail(404, 'This review link is no longer available.');
      const pageId = new URL(request.url).searchParams.get('page');
      if (request.method === 'GET') {
        if (!pageId || !mockupPageId.test(pageId) || !mockupPageHtml(found.payload, pageId)) return fail(404, 'Page not found.');
        const [rows, history] = await Promise.all([
          found.admin.from('approval_comments')
            .select('id,parent_id,created_at,author_kind,author_name,body,anchor_kind,resolved_at,mockup_viewport,mockup_x_pct,mockup_y_pct,mockup_selector,quote,quote_prefix,quote_suffix,range_start,range_end,mockup_page_id,version_id')
            .eq('request_id', found.request.id).eq('item_id', found.item.id)
            .eq('author_kind', 'client').is('deleted_at', null).order('created_at'),
          found.admin.from('approval_item_versions').select('id,version_no,payload')
            .eq('request_id', found.request.id).eq('item_id', found.item.id),
        ]);
        if (rows.error || history.error) return fail(503, 'Comments could not be loaded.');
        const versions = (history.data ?? []).flatMap(row => {
          const ref = mockupVersionRef(String(row.id), Number(row.version_no), row.payload);
          return ref ? [ref] : [];
        });
        const versionNo = Number(found.version.version_no);
        const selected = mockupVersionRef(found.version.id, versionNo, found.payload)
          ?? { id: found.version.id, versionNo: Number.isInteger(versionNo) ? versionNo : 0, payload: found.payload };
        return json({ comments: mockupPageComments(rows.data ?? [], versions, selected, pageId) });
      }
      const input = await request.json().catch(() => null);
      if (input?.versionId !== found.version.id || typeof input.body !== 'string' || !input.body.trim() || input.body.length > 4000 || input.body.includes('\0')) {
        return fail(400, 'Enter a comment of up to 4,000 characters.');
      }
      const requested = typeof input.pageId === 'string' ? input.pageId : null;
      if (!requested || !mockupPageId.test(requested)) return fail(400, 'Choose a page.');
      const page = mockupPageHtml(found.payload, requested);
      if (!page) return fail(400, 'Choose a page.');
      const anchor = input.anchor === undefined ? undefined : mockupCommentAnchor.safeParse(input.anchor);
      if (anchor && !anchor.success) return fail(400, 'That comment could not be placed.');
      let source: string | undefined;
      if (anchor?.data.kind === 'highlight') {
        const download = await found.admin.storage.from(mockupBucket).download(page.htmlKey);
        if (download.error || !validMockupHtmlDownload(download.data)) return fail(409, 'This page could not be opened.');
        source = await download.data.text();
      }
      const row = mockupCommentRow(anchor?.data, source);
      if (!row) return fail(409, 'That text is not on this page.');
      const saved = await found.admin.rpc('add_mockup_client_comment', {
        p_token_hash: found.hash,
        p_version_id: found.version.id,
        p_page_id: found.payload.pages?.length ? page.id : null,
        p_body: input.body.trim(),
        p_anchor: row,
        p_now: new Date().toISOString(),
      });
      const value = saved.data as { ok?: boolean; code?: string; id?: string } | null;
      if (saved.error || !value || value.ok === false) {
        return json({ error: value?.code === 'rate_limited' ? 'Too many comments. Please try again shortly.' : 'Comment could not be saved.' }, saved.error ? 503 : sqlStatus(value?.code));
      }
      return json({ ok: true, id: value.id }, 201);
    } catch {
      return fail(404, 'This review link is no longer available.');
    }
  };
}

export const publicMockupHeaders = PUBLIC_REVIEW_HEADERS;
