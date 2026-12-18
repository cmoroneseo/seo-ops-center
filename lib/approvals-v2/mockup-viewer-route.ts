import { randomBytes } from 'node:crypto';
import { agencyActor } from '@/lib/gbp-approvals/agency-auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { mockupRequest } from './mockup-routes';
import { staffContext } from './staff';
import { uuid } from './list';
import { isMockupKey, mockupBucket, mockupPageHtml, mockupPageId, mockupPages, mockupPayloadSchema, validMockupFile, validMockupHtmlDownload } from './mockup';
import { loadMockupPageTexts } from './mockup-pages';
import { canWriteApproval } from './permissions';
import { mockupViewerCsp, renderMockupViewer } from './mockup-viewer';

export function createMockupViewer(deps = { agencyActor, createAdminClient }) {
  return async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
    const ctx = await staffContext(request, deps);
    if (!ctx) return fail(401, 'Sign in to open this mockup.');
    if (ctx.unavailable) return fail(503, 'Memberships unavailable.');
    const { id } = await params;
    const target = await mockupRequest(ctx, id, false);
    if (!target) return fail(404, 'Mockup not found.');
    const bot = await ctx.admin.from('approval_bot_actors').select('user_id').eq('user_id', ctx.actor).maybeSingle();
    if (bot.error || bot.data) return fail(404, 'Mockup not found.');
    const org = target.organization_id;
    const url = new URL(request.url);
    const versionId = url.searchParams.get('version');
    const asset = url.searchParams.get('asset');
    const pageId = url.searchParams.get('page');
    const focus = url.searchParams.get('focus');
    if (versionId !== null && !uuid.test(versionId) || asset !== null && !['desktop', 'mobile'].includes(asset)
      || pageId !== null && !mockupPageId.test(pageId) || focus !== null && !uuid.test(focus)) {
      return fail(404, 'Mockup version not found.');
    }

    const item = await ctx.admin.from('approval_items').select('id,current_version_id')
      .eq('request_id', id).eq('organization_id', org).eq('item_type', 'mockup').maybeSingle();
    if (item.error || !item.data?.current_version_id) return fail(404, 'Mockup item not found.');
    const version = await ctx.admin.from('approval_item_versions').select('id,payload')
      .eq('id', versionId ?? item.data.current_version_id).eq('request_id', id)
      .eq('organization_id', org).eq('item_id', item.data.id).maybeSingle();
    const parsed = mockupPayloadSchema.safeParse(version.data?.payload);
    if (version.error || !version.data || !parsed.success) return fail(404, 'Mockup version not found.');

    const selectedVersionId = version.data.id;
    const page = mockupPageHtml(parsed.data, pageId);
    if (!page) return fail(404, 'Page not found.');
    const { desktopPngKey, mobilePngKey } = parsed.data;
    const htmlKey = page.htmlKey;
    const storage = ctx.admin.storage.from(mockupBucket);
    if (asset) {
      const slot = asset === 'desktop' ? 'desktopPngKey' : 'mobilePngKey';
      const key = parsed.data[slot];
      if (!key || !isMockupKey(key, org, 'png')) return fail(404, 'Screenshot not found.');
      const png = await storage.download(key);
      if (!png.data || png.error || !validMockupFile(slot, png.data.type, png.data.size)) {
        return fail(404, 'Screenshot unavailable.');
      }
      return new Response(png.data, {
        headers: { ...headers, 'Content-Type': 'image/png', 'Content-Disposition': `inline; filename="${asset}.png"` },
      });
    }

    if (!isMockupKey(htmlKey, org, 'html')) return fail(404, 'Mockup file not found.');
    const download = await storage.download(htmlKey);
    const html = !download.error && validMockupHtmlDownload(download.data)
      ? await download.data.text() : null;
    const pageTexts = await loadMockupPageTexts(parsed.data, org, { id: page.id, html }, async key => {
      const file = await storage.download(key);
      return !file.error && validMockupHtmlDownload(file.data) ? file.data.text() : null;
    });
    const pngPath = (mode: string, key?: string | null) => key && isMockupKey(key, org, 'png')
      ? `/approvals/${id}/mockup?version=${selectedVersionId}&asset=${mode}` : undefined;
    return new Response(renderMockupViewer({
      html, nonce,
      review: { requestId: id, versionId: selectedVersionId, pageId: page.id,
        canWrite: !target.archived_at && canWriteApproval(ctx.members.find(member => member.organization_id === org)?.role),
        questionsUrl: `/api/approval-requests/${id}/questions`,
        pages: mockupPages(parsed.data).map(entry => ({ id: entry.id, title: entry.title })),
        pageTexts,
        ...(focus ? { focus } : {}) },
      desktopPng: pngPath('desktop', desktopPngKey), mobilePng: pngPath('mobile', mobilePngKey),
    }), { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
  };
}

export const mockupViewer = createMockupViewer();
