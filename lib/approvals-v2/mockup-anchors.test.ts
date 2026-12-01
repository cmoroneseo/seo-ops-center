import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { JSDOM } from 'jsdom';
import {
  commentShortcut, elementPath, highlightAnchor, indexMockupText, matchesComment, numberedComments,
  percentToPoint, pointToPercent, reanchorHighlight, resolveElementPath, selectComment, viewportWidths, otherViewport, viewportLabel,
} from './mockup-anchors.mjs';
import { canonicalMockupText, sanitizeMockup } from './mockup-sanitize';
import { buildMockupSrcdoc } from './mockup-viewer';
import { mockupCommentAnchor, mockupCommentRow } from './mockup-comment-anchors';

const viewport = fc.constantFrom('mobile' as const, 'desktop' as const);
const fraction = fc.double({ min: 0, max: 1, noNaN: true });
const unicode = fc.string({ unit: 'grapheme', maxLength: 100 });

test('pin percentages round-trip document coordinates across viewports and scale factors', () => {
  fc.assert(fc.property(viewport, fc.integer({ min: 100, max: 60000 }), fraction, fraction,
    fc.double({ min: 0.02, max: 5, noNaN: true }), (mode, height, fx, fy, scale) => {
      const size = { width: viewportWidths[mode], height };
      const scaled = { width: size.width * scale, height: size.height * scale };
      const click = { x: fx * scaled.width, y: fy * scaled.height };
      const anchor = pointToPercent({ x: click.x / scale, y: click.y / scale }, size);
      assert.deepEqual(anchor, pointToPercent(click, scaled));
      const point = percentToPoint(anchor, scaled);
      assert.ok(Math.abs(click.x - point.x) <= scaled.width * 5.001e-9);
      assert.ok(Math.abs(click.y - point.y) <= scaled.height * 5.001e-9);
    }), { numRuns: 500 });
});

test('element paths round-trip generated DOM trees and reject unbounded or arbitrary selectors', () => {
  const { document } = new JSDOM().window;
  const element = fc.record({
    tag: fc.constantFrom('div', 'section', 'article', 'span', 'aside'),
    index: fc.integer({ min: 1, max: 5 }),
    named: fc.boolean(),
  });
  fc.assert(fc.property(fc.array(element, { minLength: 1, maxLength: 8 }), steps => {
    const root = document.createElement('main');
    let target: Element = root;
    for (const [depth, at] of steps.entries()) {
      const parent = target;
      for (let i = 0; i < at.index; i++) parent.append(target = document.createElement(at.tag));
      if (at.named) target.id = 'section-' + depth;
    }
    const path = elementPath(target, root);
    assert.ok(path);
    assert.equal(resolveElementPath(root, path), target);
    if (target.id) assert.equal(path, '#' + target.id);
  }));
  assert.equal(resolveElementPath(document.body, 'div, script'), null);
  let leaf = document.body as HTMLElement;
  for (let i = 0; i < 30; i++) leaf = leaf.appendChild(document.createElement('section'));
  assert.equal(elementPath(leaf, document.body), null);
  document.body.innerHTML = '<div id="duplicated"></div><div id="duplicated"></div>';
  assert.equal(elementPath(document.body.lastElementChild!, document.body), 'div:nth-of-type(2)');
  document.body.innerHTML = '<aside><div><p>decoy</p></div></aside><div><p>correct</p></div>';
  const wanted = document.body.lastElementChild!.firstElementChild!;
  assert.equal(resolveElementPath(document.body, elementPath(wanted, document.body)), wanted);
});

test('Unicode quote and context offsets round-trip in an unchanged document', () => {
  fc.assert(fc.property(unicode, unicode, unicode, (before, pick, after) => {
    const quote = '\u{1f680}' + pick;
    const text = before + quote + after;
    const start = Array.from(before).length;
    const end = start + Array.from(quote).length;
    const anchor = highlightAnchor(text, start, end)!;
    assert.equal(anchor.quote, quote);
    assert.equal(anchor.prefix, Array.from(before).slice(-64).join(''));
    assert.equal(anchor.suffix, Array.from(after).slice(0, 64).join(''));
    assert.deepEqual(reanchorHighlight(text, anchor), { start, end });
  }));
});

test('changed quotes orphan and unrelated edits keep the exact quote with nearby context', () => {
  fc.assert(fc.property(unicode, unicode, unicode, (before, after, prefixEdit) => {
    const quote = '\uE100literal quote\uE101';
    const context = 'previous section';
    const text = before + context + quote + 'following section' + after;
    const start = Array.from(before + context).length;
    const end = start + Array.from(quote).length;
    const anchor = highlightAnchor(text, start, end)!;
    assert.equal(reanchorHighlight(text.replace(quote, ''), anchor), null);
    assert.equal(reanchorHighlight(text.replace('literal quote', 'altered quote'), anchor), null);
    const inserted = 'new section ' + prefixEdit;
    const displacement = Array.from(inserted).length;
    assert.deepEqual(reanchorHighlight(inserted + text + quote, anchor), { start: start + displacement, end: end + displacement });
  }));
  assert.equal(reanchorHighlight('start same end / start same end', { start: 1, end: 5, quote: 'same', prefix: 'start ', suffix: ' end' }), null);
});

test('server indexing agrees with browser DOM indexing after HTML5 repair and entity decoding', () => {
  const input = '<!doctype html><head><title>Not document text</title><style>p{color:red}</style></head><body>\r\n<p>Hi &amp; <em>café 😀</em><table>outside<tbody><tr><td>cell</table><svg><text>Vector</text></svg><script>not text</script><textarea>\n&lt;hi&gt;</textarea>';
  const sanitized = sanitizeMockup(input);
  const dom = new JSDOM(buildMockupSrcdoc(input));
  const browser = indexMockupText<Node>(dom.window.document.body, node => node.childNodes,
    node => node.nodeType === dom.window.Node.TEXT_NODE ? node.nodeValue : null);
  assert.equal(canonicalMockupText(sanitized.body), browser.text);
  assert.match(browser.text, /Hi & café 😀outsidecellVector<hi>/);
  assert.doesNotMatch(browser.text, /not text|Not document text|color/);
});

test('the staff anchor mapper reconstructs context and rejects forged text positions', () => {
  const input = mockupCommentAnchor.parse({ kind: 'highlight', start: 6, end: 7, quote: '😀' });
  const row = mockupCommentRow(input, '<p>Hello 😀 reader</p>');
  assert.equal(row?.quote_prefix, 'Hello ');
  assert.equal(row?.quote_suffix, ' reader');
  assert.match(row?.quote_hash ?? '', /^[a-f0-9]{64}$/);
  assert.equal(mockupCommentRow(input, '<p>Hello x reader</p>'), null);
  assert.equal(mockupCommentAnchor.safeParse({ kind: 'pin', viewport: 'mobile', xPct: 101, yPct: 0 }).success, false);
});

test('shortcuts ignore editable targets, repeat, composition and modifier keys', () => {
  const { window } = new JSDOM('<input><textarea></textarea><div contenteditable><span></span></div><button></button>');
  const keyboard = (key: string, options?: KeyboardEventInit) => new window.KeyboardEvent('keydown', { key, ...options });
  assert.equal(commentShortcut(keyboard('c'), 'browse', true), 'pin');
  assert.equal(commentShortcut(keyboard('c'), 'pin', true), 'browse');
  assert.equal(commentShortcut(keyboard('Escape'), 'highlight', false), 'browse');
  assert.equal(commentShortcut(keyboard('c'), 'browse', false), null);
  for (const option of ['repeat', 'isComposing', 'altKey', 'metaKey', 'shiftKey', 'ctrlKey']) {
    assert.equal(commentShortcut(keyboard('c', { [option]: true }), 'browse', true), null);
  }
  for (const selector of ['input', 'textarea', 'span', 'button']) {
    window.document.querySelector(selector)!.addEventListener('keydown', event => {
      assert.equal(commentShortcut(event, 'browse', true), selector === 'button' ? 'pin' : null);
    });
    window.document.querySelector(selector)!.dispatchEvent(keyboard('c'));
  }
});

test('numbering is stable across viewport and status filters, with synchronized selection', () => {
  const common = { parent_id: null, resolved_at: null, created_at: '2026-11-30T12:00:00Z' };
  const threads = numberedComments([
    { ...common, id: 'c', anchor_kind: 'highlight' },
    { ...common, id: 'b', anchor_kind: 'pin', mockup_viewport: 'mobile' as const, resolved_at: common.created_at },
    { ...common, id: 'd', anchor_kind: 'page' },
    { ...common, id: 'a', anchor_kind: 'pin', mockup_viewport: 'desktop' as const },
    { ...common, id: 'e', anchor_kind: 'page', parent_id: 'b' },
  ]);
  assert.deepEqual(threads.map(thread => [thread.id, thread.number]), [['a', 1], ['b', 2], ['c', 3], ['d', null]]);
  assert.deepEqual(threads.filter(thread => matchesComment(thread, { status: 'open', kind: 'highlight' })).map(t => t.number), [3]);
  assert.deepEqual(threads.filter(thread => matchesComment(thread, { status: 'resolved', kind: 'all' })).map(t => t.number), [2]);
  assert.deepEqual(selectComment(threads[1], 'desktop'), { id: 'b', status: 'resolved', viewport: 'mobile' });
  assert.deepEqual(selectComment(threads[2], 'mobile'), { id: 'c', status: 'open', viewport: 'mobile' });
});

test('hostile HTML cannot install active nodes, event handlers, or non-data resources in the copy', () => {
  const dirty = `
    <html oNlOaD="bad()"><head><base href="https://bad.invalid"><meta http-equiv="Refresh" content="0;url=https://bad.invalid">
    <link rel=stylesheet href="https://bad.invalid/style.css"><link rel=stylesheet href="data:text/css,p%7Bcolor%3Ared%7D">
    <style>@\\69mport url(https://bad.invalid/escaped);</style><style>@import "https://bad.invalid/a"; @import "data:text/css,small%7Bcolor%3Apurple%7D";
      p { color: blue; background:url(https://bad.invalid/a); mask:u\\72l(https://bad.invalid/b);
      border-image:image-set('https://bad.invalid/c' 1x); cursor:url(data:image/png;base64,QQ==), auto; }
    </style></head><body onload=bad()>
    <ScRiPt>BAD_SCRIPT</ScRiPt><IFRAME SrCdOc="<script>BAD_FRAME</script>"></iframe>
    <object data="https://bad.invalid/"></object><embed src="https://bad.invalid/"><portal src="https://bad.invalid/"></portal>
    <form action="https://bad.invalid/"><button formaction="javascript:bad()">Bad action</button></form>
    <template><img src=x onerror=BAD_TEMPLATE></template><noscript><svg onload=BAD_NOSCRIPT></svg></noscript>
    <a href="jav&#x61;script&#x3a;bad()" onclick=bad() ping="https://bad.invalid/">Keep link text</a>
    <a href="vbsCriPt:bad()" target=_blank>Keep</a>
    <img alt="Keep image" src="data:image/png;base64,QQ==" onerror=bad() srcset="data:image/png;base64,QQ== 1x, /relative.png 2x">
    <img src="data:text/html,&lt;script&gt;bad()&lt;/script&gt;">
    <svg onload="bad()"><script>BAD_SVG</script><animate onbegin=bad()></animate><set onend=bad()></set>
      <foreignObject><iframe srcdoc="BAD_FOREIGN"></iframe></foreignObject><use href="https://bad.invalid/a.svg#x"></use>
      <rect fill="url(https://bad.invalid/a)" width="20" height="20"></rect></svg>
    <p style="background: url(https://bad.invalid/inline); color: green">Keep style</p>
    </body></html>`;
  const result = buildMockupSrcdoc(dirty);
  const doc = new JSDOM(result).window.document;
  assert.equal(doc.querySelectorAll('script,iframe,frame,object,embed,portal,form,template,noscript,base,link,foreignObject,animate,set').length, 0);
  assert.doesNotMatch(result, /bad\.invalid|BAD_|javascript:|vbscript:|data:text\/html|\/relative\.png|\son\w+=/i);
  assert.match(result, /color:\s*blue/);
  assert.match(result, /color:red/);
  assert.match(result, /color:purple/);
  assert.match(result, /color: green/);
  assert.match(result, /data:image\/png;base64,QQ==/);
  assert.equal(doc.querySelector('a')?.textContent, 'Keep link text');
});

test('threads anchored to the other viewport are identified for the side list', () => {
  assert.equal(otherViewport({ mockup_viewport: 'desktop' }, 'mobile'), 'desktop');
  assert.equal(otherViewport({ mockup_viewport: 'mobile' }, 'desktop'), 'mobile');
  assert.equal(otherViewport({ mockup_viewport: 'desktop' }, 'desktop'), null);
  assert.equal(otherViewport({ mockup_viewport: null }, 'mobile'), null);
  assert.equal(otherViewport({}, 'desktop'), null);
  assert.equal(viewportLabel('desktop'), 'Desktop');
  assert.equal(viewportLabel('mobile'), 'Mobile');
});
