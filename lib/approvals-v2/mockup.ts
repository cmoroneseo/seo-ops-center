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
}).strict().refine(payload => {
  const folder = payload.htmlKey.split('/').slice(0, 2).join('/') + '/';
  return [payload.desktopPngKey, payload.mobilePngKey].every(key => !key || key.startsWith(folder));
});
export type MockupPayload = z.infer<typeof mockupPayloadSchema>;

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
