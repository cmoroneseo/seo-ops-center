import { Parser } from 'htmlparser2';

export const mockupSrcdocCsp = [
  "default-src 'none'", 'img-src data: blob:', "style-src 'unsafe-inline' data:", 'font-src data:',
  'media-src data:', "form-action 'none'", "base-uri 'none'", "frame-src 'none'",
  "connect-src 'none'", "script-src 'none'", "object-src 'none'",
].join('; ');

export function mockupViewerCsp(nonce: string) {
  return [
    "default-src 'none'", `script-src 'nonce-${nonce}'`, "style-src 'unsafe-inline' data:",
    "img-src 'self' data: blob:", 'font-src data:', 'media-src data:', 'frame-src about:',
    "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
  ].join('; ');
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeMarkup(source: string) {
  return source.replace(/[&<>"']/g, character => entities[character]);
}

export function buildMockupSrcdoc(source: string) {
  // Put the policy before any uploaded markup. Keep standards mode and leave the
  // inlined page intact apart from markup that can navigate or issue resource hints.
  const html = source.replace(/^\uFEFF?\s*<!doctype\s+html[^>]*>/i, '');
  const edits: { start: number; end: number; replacement: string }[] = [];
  const parser = new Parser({
    onopentag(tag, attrs) {
      let replacement: string;
      if (tag === 'base' || tag === 'meta' && 'http-equiv' in attrs
        || ['animate', 'set', 'discard'].includes(tag)
        || tag === 'link' && !(attrs.rel?.toLowerCase() === 'stylesheet' && attrs.href?.startsWith('data:'))) {
        replacement = '';
      } else if ((tag === 'a' || tag === 'area') && ('href' in attrs || 'xlink:href' in attrs || 'ping' in attrs)) {
        const kept = Object.entries(attrs).filter(([name]) => !['href', 'xlink:href', 'ping'].includes(name) && /^[a-z0-9_:.\-]+$/i.test(name));
        replacement = `<${tag}${kept.map(([name, value]) => ` ${name}="${escapeMarkup(value)}"`).join('')}>`;
      } else {
        return;
      }
      edits.push({ start: parser.startIndex, end: parser.endIndex + 1, replacement });
    },
  });
  parser.end(html);
  const parts = [`<!doctype html><head><meta http-equiv="Content-Security-Policy" content="${mockupSrcdocCsp}">`];
  let index = 0;
  for (const { start, end, replacement } of edits) {
    if (start < index) continue;
    parts.push(html.slice(index, start), replacement);
    index = end;
  }
  parts.push(html.slice(index));
  return parts.join('');
}

export function renderMockupViewer({ html, desktopPng, mobilePng, nonce }: {
  html: string | null;
  desktopPng?: string;
  mobilePng?: string;
  nonce: string;
}) {
  const initial = html === null && !desktopPng && mobilePng ? 'mobile' : 'desktop';
  const screen = (mode: 'desktop' | 'mobile', path?: string) => path
    ? `<img id="${mode}-png" src="${escapeMarkup(path)}" loading="lazy" alt="${mode === 'desktop' ? 'Desktop' : 'Mobile'} mockup screenshot"${html !== null || mode !== initial ? ' hidden' : ''}>`
    : '';
  const pngLink = (mode: 'desktop' | 'mobile', path?: string) => path
    ? `<a id="${mode}-open" href="${escapeMarkup(path)}" rel="noopener noreferrer" target="_blank"${mode !== initial ? ' hidden' : ''}>Open PNG</a>`
    : '';
  const frame = html === null ? '' : `<div id="scaled"><iframe id="mockup" title="Design mockup" srcdoc="${escapeMarkup(buildMockupSrcdoc(html))}" sandbox="" referrerpolicy="no-referrer"></iframe></div>`;
  const showPng = html === null && Boolean(desktopPng || mobilePng);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mockup preview</title>
<style>
:root{color-scheme:light dark;font:14px system-ui,sans-serif}
*{box-sizing:border-box}
body{margin:0;height:100vh;display:flex;flex-direction:column;background:Canvas;color:CanvasText}
[hidden]{display:none!important}
header{padding:10px 14px;display:flex;flex-wrap:wrap;align-items:center;gap:10px;border-bottom:1px solid color-mix(in srgb,CanvasText 16%,transparent)}
.group{display:inline-flex;gap:3px;padding:3px;border-radius:8px;background:color-mix(in srgb,CanvasText 8%,Canvas)}
button,a{color:inherit;font:inherit;font-weight:600}
button{border:1px solid transparent;border-radius:6px;background:transparent;padding:6px 10px;cursor:pointer}
button[aria-pressed=true]{background:Canvas;border-color:color-mix(in srgb,CanvasText 18%,transparent)}
a{margin-inline-start:auto;text-underline-offset:3px}
main{flex:1;min-height:0;overflow:auto;padding:12px;background:color-mix(in srgb,CanvasText 6%,Canvas);}
#scaled{margin-inline:auto;width:min(100%,1440px);height:100%;overflow:hidden;background:white;box-shadow:0 2px 12px #0002}
iframe{width:1440px;height:100%;display:block;border:0;transform-origin:top left;background:white}
img{display:block;width:100%;height:auto;margin-inline:auto;background:white}
#mobile-png{max-width:390px}#desktop-png{max-width:1440px}
p{margin:16px auto;text-align:center}
</style></head>
<body><header>
<div class="group" role="group" aria-label="Viewport">
<button id="desktop" type="button" aria-pressed="${initial === 'desktop'}">Desktop <span>1440</span></button>
<button id="mobile" type="button" aria-pressed="${initial === 'mobile'}">Mobile <span>390</span></button>
</div>
${html !== null && (desktopPng || mobilePng) ? `<div class="group" role="group" aria-label="Preview format"><button id="html" type="button" aria-pressed="true">HTML</button><button id="png" type="button" aria-pressed="false"${desktopPng ? '' : ' hidden'}>PNG</button></div>` : ''}
${pngLink('desktop', desktopPng)}${pngLink('mobile', mobilePng)}
</header>
<main id="pane">${frame}${screen('desktop', desktopPng)}${screen('mobile', mobilePng)}
<p id="missing"${html !== null || showPng ? ' hidden' : ''}>The HTML preview is unavailable. Upload a new version to replace it.</p></main>
<script nonce="${escapeMarkup(nonce)}">
const get = id => document.getElementById(id);
const pane = get('pane'), frame = get('mockup'), scaled = get('scaled');
let viewport = '${initial}', png = ${html === null};
function resize() {
  if (!frame || scaled.hidden) return;
  const width = viewport === 'desktop' ? 1440 : 390;
  scaled.style.width = 'min(100%, ' + width + 'px)';
  const scale = Math.min(1, scaled.clientWidth / width) || 1;
  frame.style.width = width + 'px';
  frame.style.height = scaled.clientHeight / scale + 'px';
  frame.style.transform = 'scale(' + scale + ')';
}
function update() {
  const available = !!get(viewport + '-png');
  if (!available && frame) png = false;
  for (const mode of ['desktop', 'mobile']) {
    get(mode).setAttribute('aria-pressed', mode === viewport);
    if (get(mode + '-png')) get(mode + '-png').hidden = !png || mode !== viewport;
    if (get(mode + '-open')) get(mode + '-open').hidden = mode !== viewport;
  }
  if (scaled) scaled.hidden = png;
  if (get('png')) {
    get('png').hidden = !available;
    get('png').setAttribute('aria-pressed', png);
    get('html').setAttribute('aria-pressed', !png);
  }
  get('missing').hidden = !!frame || available;
  resize();
}
for (const mode of ['desktop', 'mobile']) get(mode).addEventListener('click', () => { viewport = mode; update(); });
get('html')?.addEventListener('click', () => { png = false; update(); });
get('png')?.addEventListener('click', () => { png = true; update(); });
if (frame) new ResizeObserver(resize).observe(pane);
update();
</script></body></html>`;
}
