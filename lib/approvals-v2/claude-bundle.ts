import { load } from 'cheerio';
import { unzipSync } from 'fflate';
import { maxMockupBytes, mockupPageTitle } from './mockup';

const maxZipBytes = 40 * 1024 * 1024;

export class ClaudeBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClaudeBundleError';
  }
}

/** Zip paths stay inside the archive. `..` and empty names are rejected. */
export function normalizeZipPath(path: string) {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
      continue;
    }
    if (part.includes('\0')) return null;
    parts.push(part);
  }
  return parts.join('/');
}

function dirname(path: string) {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function resolvePath(base: string, relative: string) {
  const clean = relative.split(/[?#]/)[0];
  return normalizeZipPath(base ? `${base}/${clean}` : clean);
}

function mediaType(path: string) {
  const name = path.toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.avif')) return 'image/avif';
  if (name.endsWith('.bmp')) return 'image/bmp';
  if (name.endsWith('.svg')) return 'image/svg+xml';
  if (name.endsWith('.woff2')) return 'font/woff2';
  if (name.endsWith('.woff')) return 'font/woff';
  if (name.endsWith('.ttf')) return 'font/ttf';
  if (name.endsWith('.otf')) return 'font/otf';
  return null;
}

function base64(bytes: Uint8Array) {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + chunk, bytes.length)));
  }
  return btoa(binary);
}

function dataUri(bytes: Uint8Array, type: string) {
  return `data:${type};base64,${base64(bytes)}`;
}

function archive(files: Map<string, Uint8Array>) {
  const map = new Map<string, Uint8Array>();
  let total = 0;
  for (const [raw, bytes] of files) {
    total += bytes.byteLength;
    if (total > maxZipBytes) throw new ClaudeBundleError('This export is too large.');
    const key = normalizeZipPath(raw);
    if (key) map.set(key, bytes);
  }
  return map;
}

function documentPath(files: Map<string, Uint8Array>) {
  const html = [...files.keys()].filter(path => /\.html?$/i.test(path) && !path.startsWith('vendor/'));
  const root = html.filter(path => !path.includes('/'));
  const design = root.find(path => path.toLowerCase().endsWith('.dc.html'));
  const pick = design ?? root[0] ?? html[0];
  if (!pick) throw new ClaudeBundleError('This export does not contain an HTML page.');
  return pick;
}

function hexColor(value: string | undefined, fallback: string) {
  return value && /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/.test(value) ? value : fallback;
}

function accentDefaults(source: string) {
  const read = (name: string, fallback: string) => hexColor(
    new RegExp(`${name}\\s*:\\s*this\\.props\\.${name}\\s*\\?\\?\\s*['"](#[0-9a-fA-F]{3,8})['"]`).exec(source)?.[1],
    fallback,
  );
  return { accent: read('accent', '#3A9E3E'), accentDeep: read('accentDeep', '#2A7A2E') };
}

function inlineCss(css: string, cssPath: string, files: Map<string, Uint8Array>) {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, _quote: string, ref: string) => {
    const target = ref.trim();
    if (/^(?:data:|#)/i.test(target)) return full;
    if (/^(?:https?:|\/\/)/i.test(target)) return 'none';
    const resolved = resolvePath(dirname(cssPath), target);
    const bytes = resolved ? files.get(resolved) : undefined;
    const type = resolved ? mediaType(resolved) : null;
    if (!resolved || !bytes || !type) return 'none';
    return `url("${dataUri(bytes, type)}")`;
  });
}

function decode(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes);
}

function withoutScripts(html: string) {
  const $ = load(html, { scriptingEnabled: false });
  $('script, noscript').remove();
  return $.html();
}

/**
 * Turn a Claude Design `.zip` (or any folder of relative HTML, images, and fonts)
 * into one HTML document the mockup sanitizer can render with scripts removed.
 */
export function flattenClaudeDesignBundle(files: Map<string, Uint8Array>) {
  const stored = archive(files);
  const path = documentPath(stored);
  const bytes = stored.get(path);
  if (!bytes) throw new ClaudeBundleError('This export does not contain an HTML page.');
  let html = decode(bytes);
  const colors = accentDefaults(html);
  html = html.replaceAll('{{accentDeep}}', colors.accentDeep).replaceAll('{{accent}}', colors.accent);
  html = html.replace(/<link\b[^>]*href=(['"])([^'"]+)\1[^>]*>/gi, (tag, _quote: string, href: string) => {
    if (!/rel\s*=\s*['"]?stylesheet/i.test(tag) && !/\.css(?:[?#]|$)/i.test(href)) return tag;
    const resolved = resolvePath(dirname(path), href);
    const sheet = resolved ? stored.get(resolved) : undefined;
    if (!resolved || !sheet) return '';
    const css = inlineCss(decode(sheet), resolved, stored).replace(/<\/style/gi, '<\\/style');
    return `<style>${css}</style>`;
  });
  html = withoutScripts(html);
  html = inlineCss(html, path, stored);
  html = html.replace(/(\s(?:src|href|poster)\s*=\s*)(['"])([^'"]+)\2/gi, (full, prefix: string, quote: string, ref: string) => {
    if (/^(?:data:|#|mailto:|tel:)/i.test(ref)) return full;
    if (/^(?:https?:|\/\/)/i.test(ref)) return `${prefix}${quote}${quote}`;
    const resolved = resolvePath(dirname(path), ref);
    const file = resolved ? stored.get(resolved) : undefined;
    const type = resolved ? mediaType(resolved) : null;
    if (!resolved || !file || !type) return `${prefix}${quote}${quote}`;
    return `${prefix}${quote}${dataUri(file, type)}${quote}`;
  });
  const helmet = /<helmet\b[^>]*>([\s\S]*?)<\/helmet>/i.exec(html);
  if (helmet) {
    html = html.replace(helmet[0], '');
    html = html.replace(/<\/head>/i, `${helmet[1]}</head>`);
  }
  html = html.replace(/<\/?x-dc\b[^>]*>/gi, '');
  if (new TextEncoder().encode(html).byteLength > maxMockupBytes) {
    throw new ClaudeBundleError('This page is larger than 20 MB after images and fonts are included.');
  }
  const extracted = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '';
  const title = extracted.trim() ? mockupPageTitle(extracted) : 'Design';
  return { html, title };
}

export function flattenClaudeZip(bytes: Uint8Array) {
  if (bytes.byteLength > maxZipBytes) throw new ClaudeBundleError('This export is too large.');
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new ClaudeBundleError('This .zip file could not be read.');
  }
  return flattenClaudeDesignBundle(new Map(Object.entries(entries)));
}
