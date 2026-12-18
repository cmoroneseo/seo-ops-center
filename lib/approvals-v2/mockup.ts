import { z } from 'zod';

export const mockupBucket = 'design-mockups';
export const maxMockupBytes = 20 * 1024 * 1024;
export const mockupFiles = {
  htmlKey: { mime: 'text/html', extension: 'html', label: 'HTML file' },
  desktopPngKey: { mime: 'image/png', extension: 'png', label: 'Desktop PNG' },
  mobilePngKey: { mime: 'image/png', extension: 'png', label: 'Mobile PNG' },
} as const;
export type MockupFileKey = keyof typeof mockupFiles;
export const mockupFileKeys = Object.keys(mockupFiles) as MockupFileKey[];

const uuidPart = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const keyPattern = (extension: string) => new RegExp(`^${uuidPart}/${uuidPart}/${uuidPart}\\.${extension}$`);
export const mockupPageId = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const mockupPageSchema = z.object({
  id: z.string().regex(mockupPageId),
  title: z.string().trim().min(1).max(120),
  htmlKey: z.string().regex(keyPattern('html')),
}).strict();
export type MockupPage = z.infer<typeof mockupPageSchema>;

export const mockupDocUrl = z.string().max(2048).refine(value => {
  if (!/^https:\/\/[^\s/\\?#]+[^\s\\]*$/.test(value)) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}, 'Enter a valid HTTPS spec link.');

export const mockupPayloadSchema = z.object({
  htmlKey: z.string().regex(keyPattern('html')),
  desktopPngKey: z.string().regex(keyPattern('png')).nullish(),
  mobilePngKey: z.string().regex(keyPattern('png')).nullish(),
  docUrl: mockupDocUrl.nullish(),
  pages: z.array(mockupPageSchema).min(1).max(8).optional(),
}).strict().refine(payload => {
  const folder = payload.htmlKey.split('/').slice(0, 2).join('/') + '/';
  const pages = payload.pages ?? [];
  const ids = new Set(pages.map(page => page.id));
  return [payload.desktopPngKey, payload.mobilePngKey].every(key => !key || key.startsWith(folder))
    && ids.size === pages.length
    && pages.every(page => page.htmlKey.startsWith(folder))
    && (pages.length === 0 || pages[0].htmlKey === payload.htmlKey);
});
export type MockupPayload = z.infer<typeof mockupPayloadSchema>;

/** One page when the stored payload is a single HTML file. */
export function mockupPages(payload: Pick<MockupPayload, 'htmlKey' | 'pages'>): MockupPage[] {
  if (payload.pages?.length) return payload.pages;
  return [{ id: 'page', title: 'Design', htmlKey: payload.htmlKey }];
}

export function mockupPageHtml(payload: Pick<MockupPayload, 'htmlKey' | 'pages'>, pageId?: string | null) {
  const pages = mockupPages(payload);
  if (!pageId) return pages[0];
  return pages.find(page => page.id === pageId) ?? null;
}

const trailingMockupLabel = /(?:\s*[-–—|:]\s*|\s+)(?:design\s+)?mockups?\s*$/i;
const onlyMockupLabel = /^(?:design\s+)?mockups?$/i;

/** Drop a trailing internal label such as "mockup" or "design mockup". */
export function mockupPageTitle(value: string) {
  let cleaned = value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (onlyMockupLabel.test(cleaned)) cleaned = '';
  else {
    for (let pass = 0; pass < 3 && trailingMockupLabel.test(cleaned); pass += 1) {
      cleaned = cleaned.replace(trailingMockupLabel, '').trim();
    }
    cleaned = cleaned.replace(/[\s\-–—|:]+$/g, '').trim();
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim().slice(0, 120);
  return cleaned || 'Page';
}

export function titleFromFilename(name: string) {
  const base = name.split(/[/\\]/).pop() ?? '';
  return mockupPageTitle(base.replace(/\.dc\.html$/i, '').replace(/\.html?$/i, '').replace(/\.zip$/i, '').replace(/[-_]+/g, ' '));
}

/** Several HTML files share one payload. A single file keeps the original shape. */
export function mockupPayloadFromUploads(keys: { title: string; htmlKey: string }[], docUrl?: string | null): MockupPayload {
  const htmlKey = keys[0]?.htmlKey;
  if (!htmlKey) throw new Error('Choose an HTML file.');
  const payload: MockupPayload = { htmlKey, ...(docUrl ? { docUrl } : {}) };
  if (keys.length > 1) {
    payload.pages = keys.map((key, index) => ({
      id: index === 0 ? 'page' : `page-${index + 1}`,
      title: mockupPageTitle(key.title),
      htmlKey: key.htmlKey,
    }));
  }
  return payload;
}

export function isMockupKey(key: string, orgId: string, extension: 'html' | 'png') {
  return key.startsWith(`${orgId}/`) && keyPattern(extension).test(key);
}

// Hosted Supabase Storage rewrites HTML responses to text/plain on download
// (by design, so stored HTML never renders on its origin), even though the
// object metadata keeps text/html. Upload already enforced text/html, and the
// caller has checked the org-scoped .html key, so accept either type here.
export function validMockupHtmlDownload(blob: { type: string; size: number } | null | undefined) {
  const mime = blob?.type.split(';')[0].trim().toLowerCase();
  return !!blob && (mime === 'text/html' || mime === 'text/plain' || mime === '')
    && validMockupFile('htmlKey', 'text/html', blob.size);
}

export function validMockupFile(slot: MockupFileKey, mime: unknown, size: unknown, name?: string) {
  const format = mockupFiles[slot];
  return mime === format.mime && typeof size === 'number'
    && Number.isInteger(size) && size > 0 && size <= maxMockupBytes
    && (name === undefined || name.toLowerCase().endsWith(`.${format.extension}`));
}
