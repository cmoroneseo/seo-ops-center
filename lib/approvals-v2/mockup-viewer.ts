import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeMockupMarkup as escape, sanitizeMockup } from './mockup-sanitize';

export const mockupSrcdocCsp = [
  "default-src 'none'", 'img-src data: blob:', "style-src 'unsafe-inline' data:", 'font-src data:',
  'media-src data:', "form-action 'none'", "base-uri 'none'", "frame-src 'none'",
  "connect-src 'none'", "script-src 'none'", "object-src 'none'",
].join('; ');

export function mockupViewerCsp(nonce: string) {
  return [
    "default-src 'none'", `script-src 'nonce-${nonce}'`, "style-src 'unsafe-inline' data:",
    "img-src 'self' data: blob:", 'font-src data:', 'media-src data:', 'frame-src about:',
    "connect-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
  ].join('; ');
}

export function buildMockupSrcdoc(source: string) {
  const { rootAttributes, bodyAttributes, styles, body } = sanitizeMockup(source);
  // The layout reference stays fixed when the document iframe grows to its full height.
  return `<!doctype html><html${rootAttributes}><head><meta http-equiv="Content-Security-Policy" content="${mockupSrcdocCsp}"><meta charset="utf-8"><style id="viewport-units">
  html{scrollbar-width:none;--approval-mockup-vw:14.4px;--approval-mockup-vh:9px;--approval-mockup-vmin:9px;--approval-mockup-vmax:14.4px}
  @media(max-width:600px){html{--approval-mockup-vw:3.9px;--approval-mockup-vh:8.44px;--approval-mockup-vmin:3.9px;--approval-mockup-vmax:8.44px}}
  </style>${styles}</head><body${bodyAttributes}>${body}</body></html>`;
}

const css = readFileSync(join(process.cwd(), 'lib/approvals-v2/mockup-viewer.css'), 'utf8');
// The viewer document has no Next.js runtime. Inline these trusted sources under
// its per-response nonce, so the opaque, scriptless preview needs no bridge.
const anchorScript = readFileSync(join(process.cwd(), 'lib/approvals-v2/mockup-anchors.mjs'), 'utf8').replace(/^export /gm, '');
const viewerScript = readFileSync(join(process.cwd(), 'lib/approvals-v2/mockup-viewer-client.js'), 'utf8');

export function renderMockupViewer({ html, desktopPng, mobilePng, nonce, review }: {
  html: string | null;
  desktopPng?: string;
  mobilePng?: string;
  nonce: string;
  review?: {
    requestId?: string; versionId: string; canWrite: boolean; endpoint?: string; pageId?: string; client?: boolean;
    questionsUrl?: string; pages?: { id: string; title: string }[]; pageTexts?: Record<string, string>;
    focus?: string; locked?: boolean;
  };
}) {
  const initial = html === null && !desktopPng && mobilePng ? 'mobile' : 'desktop';
  const screen = (mode: 'desktop' | 'mobile', path?: string) => path
    ? `<img id="${mode}-png" src="${escape(path)}" loading="lazy" alt="${mode === 'desktop' ? 'Desktop' : 'Mobile'} mockup screenshot"${html !== null || mode !== initial ? ' hidden' : ''}>`
    : '';
  const pngLink = (mode: 'desktop' | 'mobile', path?: string) => path
    ? `<a class="asset-link" id="${mode}-open" href="${escape(path)}" rel="noopener noreferrer" target="_blank"${mode !== initial ? ' hidden' : ''}>Open PNG</a>`
    : '';
  const frame = html === null ? '' : `<div id="scaled">
    <iframe id="mockup" title="Page design" srcdoc="${escape(buildMockupSrcdoc(html))}" sandbox="" referrerpolicy="no-referrer" tabindex="-1"></iframe>
    <div id="measurement" inert aria-hidden="true"></div>
    <div id="hit-layer" hidden></div><div id="markers"></div><div id="preview-tip" role="tooltip" hidden></div>
  </div>`;
  const controls = review?.canWrite && html !== null ? `<div class="group" role="group" aria-label="Annotation tools">
    <button id="pin-tool" type="button" aria-pressed="false" aria-keyshortcuts="C" title="Click anywhere on the page to place a pin (C)">Comment <kbd aria-hidden="true">C</kbd></button>
    <button id="text-tool" type="button" aria-pressed="false" title="Select text on the page to comment on it">Highlight text</button>
    <button id="text-done" type="button" hidden disabled>Comment on selection</button>
    </div>${review.questionsUrl && !review.client ? `<div class="group" role="group" aria-label="What you are adding"><button id="kind-note" type="button" aria-pressed="true">Note</button><button id="kind-question" type="button" aria-pressed="false">Question</button></div>` : ''}<p id="selection-help" role="status" hidden></p>` : '';
  const comments = !review ? '' : `<aside id="comments" aria-label="Review">
    <div class="comments-head"><div class="heading"><h2>Review <span id="comment-count" class="chip" hidden></span></h2>
    ${review.canWrite ? '<button id="general-tool" type="button">' + (review.client ? 'Add a note' : 'Add general') + '</button>' : ''}</div>
    <div class="lane" role="group" aria-label="Show"><button id="lane-all" type="button" aria-pressed="true">All</button><button id="lane-questions" type="button" aria-pressed="false">Questions <span id="question-open-count"></span></button><button id="lane-feedback" type="button" aria-pressed="false">Feedback</button></div>
    <div class="filters"><select id="status-filter" aria-label="Comment status"><option value="open">Open</option><option value="resolved">Resolved</option></select>
    <select id="kind-filter" aria-label="Comment type"><option value="all">All types</option><option value="pin">Pins</option><option value="highlight">Highlights</option><option value="page">General</option></select></div></div>
    <p id="comment-error" role="alert" hidden></p>
    <p id="comment-status" class="sr-status" role="status" aria-live="polite"></p>
    <form id="composer" hidden><strong id="composer-title"></strong><blockquote id="composer-quote" hidden></blockquote>
    <textarea id="comment-body" aria-label="Comment" maxlength="4000" rows="3" required></textarea>
    <div class="actions"><button class="primary" type="submit">Post comment</button><button id="cancel-comment" type="button">Cancel</button></div></form>
    <section id="thread-detail" aria-label="Selected thread" hidden></section>
    <div id="thread-list"></div></aside>`;
  const config = JSON.stringify({ initial, png: html === null, review }).replace(/</g, '\\u003c');

  const theme = review?.client ? ' class="client-light"' : '';
  return `<!doctype html>
<html lang="en"${theme}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Design preview</title><style>${css}</style></head><body><header>
<div class="group" role="group" aria-label="Viewport">
<button id="desktop" type="button" aria-pressed="${initial === 'desktop'}">Desktop <span>1440</span></button>
<button id="mobile" type="button" aria-pressed="${initial === 'mobile'}">Mobile <span>390</span></button></div>
${html !== null && (desktopPng || mobilePng) ? `<div class="group" role="group" aria-label="Preview format"><button id="html" type="button" aria-pressed="true">HTML</button><button id="png" type="button" aria-pressed="false"${desktopPng ? '' : ' hidden'}>PNG</button></div>` : ''}
${controls}${pngLink('desktop', desktopPng)}${pngLink('mobile', mobilePng)}</header>
<div id="workspace"${review ? '' : ' class="preview-only"'}><main id="pane" tabindex="0" aria-label="Mockup canvas">
${frame}${screen('desktop', desktopPng)}${screen('mobile', mobilePng)}
<p id="missing"${html !== null || desktopPng || mobilePng ? ' hidden' : ''}>The HTML preview is unavailable. Upload a new version to replace it.</p></main>
${comments}</div>
<script nonce="${escape(nonce)}">
(() => {
'use strict';
const config = ${config};
${anchorScript}
${viewerScript}
})();
</script></body></html>`;
}
