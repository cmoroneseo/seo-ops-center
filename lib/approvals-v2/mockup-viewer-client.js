/* global config, viewportWidths, pointToPercent, percentToPoint, elementPath, indexMockupText, highlightAnchor, reanchorHighlight, commentShortcut, numberedComments, matchesComment, selectComment, otherViewport, viewportLabel, questionAnchors, questionMessages, questionNeedsAttention, questionVisibleOnPage, highlightClipInfo, enclosingFaq */
const get = id => document.getElementById(id);
const pane = get('pane');
const frame = get('mockup');
const scaled = get('scaled');
const measurement = get('measurement');
const markers = get('markers');
const tip = get('preview-tip');
const hitLayer = get('hit-layer');
const sidebar = get('comments');
const list = get('thread-list');
const detail = get('thread-detail');
const composer = get('composer');
const canWrite = config.review?.canWrite;
const clientReview = !!config.review?.client;
const staffMode = !clientReview;
const endpoint = config.review && (config.review.endpoint
  || (config.review.requestId && '/api/approval-requests/' + config.review.requestId + '/comments'));
const commentsUrl = endpoint && endpoint + '?version=' + encodeURIComponent(config.review.versionId)
  + (config.review.pageId ? '&page=' + encodeURIComponent(config.review.pageId) : '');
let viewport = config.initial;
let png = config.png;
let mode = 'browse';
let comments = [];
let threads = [];
let repliesByThread = new Map();
let selection = null;
let pending = null;
let selectedId = null;
let confirmingId = null;
let busy = false;
let loadFailed = false;
let filters = { status: 'open', kind: 'all' };
let questions = [];
let selectedQuestionId = null;
let questionsFailed = false;
let adding = 'note';
let lane = 'all';
let pulseQuestionId = null;
let didFocus = false;
let editingQuestionId = null;
let editDraft = '';
let editError = '';
let dimensions = { width: viewportWidths[viewport], height: 1, scale: 1 };
let queuedResize = 0;

const add = (tag, parent, content, className) => {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  if (className) node.className = className;
  parent.append(node);
  return node;
};
const pressed = (id, value) => get(id)?.setAttribute('aria-pressed', String(value));
const focus = node => node?.focus({ preventScroll: true });
const when = date => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const reveal = node => node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });

// Parse the already sanitized srcdoc attribute. The opaque frame itself is
// never read. A closed shadow tree confines selectors and the layout tree.
const shadow = measurement?.attachShadow({ mode: 'closed' });
const source = frame ? new DOMParser().parseFromString(frame.getAttribute('srcdoc'), 'text/html') : null;
const sourceCss = source ? [...source.head.querySelectorAll('style')].map(node => node.textContent).join('\n') : '';
const shadowStyle = shadow && add('style', shadow);
if (shadow) add('style', shadow, `
  :host(.selecting) body, :host(.selecting) body * { user-select: text !important }
  :host(.selecting) :is(input,select,textarea,button,video,audio) { pointer-events: none !important }
`);
const html = source && document.importNode(source.documentElement, false);
const body = source && document.importNode(source.body, true);
if (shadow && html && body) {
  html.setAttribute('data-approval-mockup-root', '');
  shadow.append(html);
  html.append(body);
}
const index = body && indexMockupText(body, node => node.childNodes, node => node.nodeType === Node.TEXT_NODE ? node.data : null);
const highlightRanges = new Map();

function referenceMedia(query, width) {
  const height = width === viewportWidths.mobile ? 844 : 900;
  const constant = result => result ? '(min-width: 0px)' : '(max-width: 0px)';
  return query.replace(/\(\s*orientation\s*:\s*(portrait|landscape)\s*\)|\(([^()]*)\)/gi, (original, orientation, condition) => {
    if (orientation) return constant((width < height) === (orientation.toLowerCase() === 'portrait'));
    if (!condition) return original;
    const features = { width, height, 'aspect-ratio': width / height };
    const value = raw => {
      const token = raw.trim().toLowerCase();
      if (token in features) return features[token];
      const length = /^([\d.]+)(px|rem|em)?$/.exec(token);
      if (length) return Number(length[1]) * (length[2] && length[2] !== 'px' ? 16 : 1);
      const ratio = /^([\d.]+)\s*\/\s*([\d.]+)$/.exec(token);
      return ratio ? Number(ratio[1]) / Number(ratio[2]) : NaN;
    };
    const colon = /^\s*(?:(min|max)-)?(width|height|aspect-ratio)\s*:\s*(.+)$/i.exec(condition);
    if (colon) {
      const size = value(colon[2]);
      const limit = value(colon[3]);
      if (!Number.isFinite(limit)) return original;
      const bound = colon[1]?.toLowerCase();
      return constant(bound === 'min' ? size >= limit : bound === 'max' ? size <= limit : size === limit);
    }
    const pieces = condition.trim().split(/\s*(<=|>=|=|<|>)\s*/);
    if (pieces.length < 3 || !pieces.some(piece => Object.hasOwn(features, piece.toLowerCase()))) return original;
    const compare = (left, op, right) => ({ '<': left < right, '>': left > right, '<=': left <= right, '>=': left >= right, '=': left === right })[op];
    if (!pieces.filter((_, i) => i % 2 === 0).every(piece => Number.isFinite(value(piece)))) return original;
    return constant(compare(value(pieces[0]), pieces[1], value(pieces[2]))
      && (pieces.length < 5 || compare(value(pieces[2]), pieces[3], value(pieces[4]))));
  });
}

let stylesheet;
if (shadow && typeof CSSStyleSheet !== 'undefined' && CSSStyleSheet.prototype.replaceSync) {
  try {
    stylesheet = new CSSStyleSheet();
    stylesheet.replaceSync(sourceCss);
  } catch {
    stylesheet = undefined;
  }
}
const fonts = shadow && add('style', document.head);
function applyViewportCss(width) {
  if (!stylesheet) {
    shadowStyle.textContent = sourceCss.replace(/:root\b/g, '[data-approval-mockup-root]');
    return;
  }
  const fontRules = [];
  function ruleText(rule, copy) {
    if (copy && rule.type === CSSRule.FONT_FACE_RULE) {
      fontRules.push(rule.cssText);
      return '';
    }
    const raw = rule.cssText;
    if (copy && rule.selectorText && /:host(?:-context)?\b|::slotted\b|::part\b/.test(rule.selectorText)) return '';
    const children = () => [...(rule.cssRules ?? [])].map(child => ruleText(child, copy)).join('\n');
    if (rule.type === CSSRule.MEDIA_RULE) {
      return '@media ' + referenceMedia(rule.conditionText, width) + '{' + children() + '}';
    }
    if (rule.type === CSSRule.STYLE_RULE) {
      const selector = copy ? rule.selectorText.replace(/:root\b/g, '[data-approval-mockup-root]') : rule.selectorText;
      return selector + '{' + rule.style.cssText + children() + '}';
    }
    if (rule.cssRules && raw.startsWith('@') && !/^@(?:-webkit-)?keyframes/i.test(raw)) {
      return raw.slice(0, raw.indexOf('{') + 1) + children() + '}';
    }
    return raw;
  }
  const rules = [...stylesheet.cssRules];
  shadowStyle.textContent = rules.map(rule => ruleText(rule, true)).join('\n');
  if (fonts.textContent !== fontRules.join('\n')) fonts.textContent = fontRules.join('\n');

  // Both surfaces evaluate dimension breakpoints against the same reference
  // width/height even though the painted iframe grows with the page.
  const preview = source.createElement('style');
  preview.textContent = rules.map(rule => ruleText(rule, false)).join('\n').replace(/<\/style/gi, '\\3c /style');
  source.head.querySelectorAll('style').forEach(node => node.remove());
  source.head.append(preview);
  frame.srcdoc = '<!doctype html>' + source.documentElement.outerHTML;
}

function queueResize() {
  if (queuedResize || !frame) return;
  queuedResize = requestAnimationFrame(() => {
    queuedResize = 0;
    resize();
  });
}

function resize() {
  if (!frame || scaled.hidden) return;
  const width = viewportWidths[viewport];
  scaled.style.width = 'min(100%, ' + width + 'px)';
  const scale = Math.min(1, scaled.clientWidth / width) || 1;
  const transform = 'scale(' + scale + ')';
  for (const surface of [frame, measurement]) {
    surface.style.width = width + 'px';
    surface.style.transform = transform;
  }
  if (measurement.dataset.viewport !== viewport) {
    measurement.style.height = (viewport === 'mobile' ? 844 : 900) + 'px';
    applyViewportCss(width);
    measurement.dataset.viewport = viewport;
  }
  const top = measurement.getBoundingClientRect().top;
  const fromTop = node => (node.getBoundingClientRect().top - top) / scale;
  // HTML/body margin and positioned descendants are included in the root
  // scroll extent. Absolute bounds supplement engines where root margins
  // collapse through the shadow host.
  const measured = Math.max(html.scrollHeight + fromTop(html), body.scrollHeight + fromTop(body),
    (body.getBoundingClientRect().bottom - top) / scale);
  const height = Math.max(1, Math.ceil(measured || pane.clientHeight / scale));
  dimensions = { width, height, scale };
  frame.style.height = measurement.style.height = height + 'px';
  scaled.style.height = height * scale + 'px';
  renderMarkers();
}

function setMode(next, returnFocus = false) {
  mode = next;
  pressed('pin-tool', mode === 'pin');
  pressed('text-tool', mode === 'highlight');
  if (frame) {
    const selecting = mode === 'highlight';
    measurement.inert = !selecting;
    measurement.setAttribute('aria-hidden', String(!selecting));
    measurement.classList.toggle('selecting', selecting);
    frame.setAttribute('aria-hidden', String(selecting));
    hitLayer.hidden = mode !== 'pin';
    markers.classList.toggle('passive', selecting);
    if (!selecting) {
      selection = null;
      window.getSelection()?.removeAllRanges();
    }
  }
  if (get('text-done')) get('text-done').hidden = mode !== 'highlight';
  const help = get('selection-help');
  if (help) {
    help.hidden = mode === 'browse';
    const asking = adding === 'question';
    help.textContent = mode === 'pin'
      ? (asking ? 'Click anywhere on the page to ask a question. Esc to exit.' : 'Click anywhere on the page to place a pin. Esc to exit.')
      : (asking ? 'Select text, then choose Ask about selection.' : 'Select text, then choose Comment on selection.');
  }
  if (returnFocus) focus(pane);
}

function updatePreview() {
  const available = !!get(viewport + '-png');
  if (!available && frame) png = false;
  for (const choice of Object.keys(viewportWidths)) {
    pressed(choice, choice === viewport);
    if (get(choice + '-png')) get(choice + '-png').hidden = !png || choice !== viewport;
    if (get(choice + '-open')) get(choice + '-open').hidden = choice !== viewport;
  }
  if (scaled) scaled.hidden = png;
  if (get('png')) {
    get('png').hidden = !available;
    pressed('png', png);
    pressed('html', !png);
  }
  if (get('pin-tool')) get('pin-tool').disabled = png;
  if (get('text-tool')) get('text-tool').disabled = png;
  get('missing').hidden = !!frame || available;
  resize();
}

function place(node, x, y) {
  Object.assign(node.style, { left: x + 'px', top: y + 'px' });
}

function nodeAtOffset(offset) {
  if (!index) return null;
  const entry = index.entries.find(item => item.end > offset) ?? index.entries.at(-1);
  return entry?.node ?? null;
}
function highlightLayout(anchor, stage) {
  const empty = { rectangles: [], faq: null };
  if (!index || !anchor) return empty;
  const range = document.createRange();
  if (!range.getClientRects) return empty;
  const fragments = [];
  let faq = null;
  const first = index.entries.findIndex(entry => entry.end > anchor.start);
  if (first === -1) return empty;
  for (let i = first; i < index.entries.length && index.entries[i].start < anchor.end; i++) {
    const entry = index.entries[i];
    const points = Array.from(entry.node.data);
    const utf16 = point => points.slice(0, point - entry.start).join('').length;
    range.setStart(entry.node, utf16(Math.max(entry.start, anchor.start)));
    range.setEnd(entry.node, utf16(Math.min(entry.end, anchor.end)));
    const host = entry.node.parentElement || entry.node;
    for (const rect of range.getClientRects()) {
      const clip = highlightClipInfo(host, rect, body);
      if (clip.clipped) {
        if (clip.faq?.collapsed) faq = clip.faq;
        continue;
      }
      const left = Math.max(rect.left, stage.left);
      const top = Math.max(rect.top, stage.top);
      const right = Math.min(rect.right, stage.right);
      const bottom = Math.min(rect.bottom, stage.bottom);
      if (right > left && bottom > top) fragments.push({ x: left - stage.left, y: top - stage.top, width: right - left, height: bottom - top });
    }
    if (!fragments.length) {
      const clip = highlightClipInfo(host, host.getBoundingClientRect?.() ?? null, body);
      if (clip.clipped && clip.faq?.collapsed) faq = clip.faq;
    }
  }
  return { rectangles: fragments, faq: fragments.length ? null : faq };
}
function faqHeaderPoint(faq, stage) {
  const header = faq?.header;
  if (!header?.getBoundingClientRect) return null;
  const box = header.getBoundingClientRect();
  const x = Math.max(14, Math.min(scaled.clientWidth - 14, box.right - stage.left - 22));
  const y = Math.max(14, Math.min(scaled.clientHeight - 14, box.top - stage.top + box.height / 2));
  return { x, y };
}
function twinOf(node) {
  const steps = [];
  for (let current = node; current && current !== body; current = current.parentElement) {
    steps.unshift(Array.prototype.indexOf.call(current.parentElement.children, current));
  }
  let twin = source?.body;
  for (const index of steps) twin = twin?.children[index];
  return twin;
}
function mirrorNode(node) {
  const twin = twinOf(node);
  if (!twin || !node) return;
  if (node.localName === 'details') twin.open = node.open;
  if (node.hasAttribute?.('aria-expanded') || twin.hasAttribute?.('aria-expanded')) {
    twin.setAttribute('aria-expanded', node.getAttribute('aria-expanded') ?? 'false');
  }
  if (node.className) twin.className = node.className;
  if (node.style) {
    twin.style.maxHeight = node.style.maxHeight;
    twin.style.height = node.style.height;
  }
  twin.hidden = !!node.hidden;
}
function rewritePreview() {
  if (!source) return;
  measurement.classList.add('revealing');
  frame.srcdoc = '<!doctype html>' + source.documentElement.outerHTML;
}
function scheduleHighlightSync() {
  resize();
  const sync = () => resize();
  measurement?.addEventListener('transitionend', sync, { once: true });
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : next => setTimeout(next, 16);
  raf(() => raf(sync));
  setTimeout(sync, 320);
}
function expandFaq(faq) {
  if (!faq?.collapsed && faq?.kind === 'details' && faq.item?.open) return false;
  if (faq.kind === 'details' && faq.item && !faq.item.open) {
    faq.item.open = true;
    mirrorDetails(faq.item);
    scheduleHighlightSync();
    return true;
  }
  const trigger = faq.trigger || faq.header;
  if (trigger?.getAttribute?.('aria-expanded') === 'false') trigger.setAttribute('aria-expanded', 'true');
  faq.item?.classList?.add('open');
  if (faq.panel) {
    faq.panel.hidden = false;
    if (faq.panel.style) {
      faq.panel.style.maxHeight = 'none';
      if (faq.panel.style.height === '0px' || faq.panel.style.height === '0') faq.panel.style.height = 'auto';
    }
    mirrorNode(faq.panel);
  }
  if (trigger) mirrorNode(trigger);
  if (faq.item) mirrorNode(faq.item);
  rewritePreview();
  scheduleHighlightSync();
  return true;
}
function toggleFaq(faq) {
  if (!faq) return false;
  if (faq.kind === 'details' && faq.item) {
    toggleDetails(faq.item);
    scheduleHighlightSync();
    return true;
  }
  if (faq.collapsed) return expandFaq(faq);
  const trigger = faq.trigger || faq.header;
  if (trigger?.getAttribute?.('aria-expanded') === 'true') trigger.setAttribute('aria-expanded', 'false');
  faq.item?.classList?.remove('open');
  if (faq.panel && faq.panel !== faq.item && faq.panel.style) faq.panel.style.maxHeight = '';
  if (faq.panel) mirrorNode(faq.panel);
  if (trigger) mirrorNode(trigger);
  if (faq.item) mirrorNode(faq.item);
  rewritePreview();
  scheduleHighlightSync();
  return true;
}
function revealQuestionFaq(question) {
  if (!question || !index) return;
  const anchors = questionAnchors(question, config.review?.pageId, index.text);
  for (const anchor of anchors) {
    if (anchor.kind !== 'highlight') continue;
    const node = nodeAtOffset(anchor.start);
    const host = node?.parentElement || node;
    const faq = enclosingFaq(host, body) || highlightClipInfo(host, host?.getBoundingClientRect?.() ?? null, body).faq;
    if (faq?.collapsed) expandFaq(faq);
  }
}

function showTip(comment, x, y) {
  tip.textContent = comment.author_name + ' · ' + comment.body.slice(0, 125) + (comment.body.length > 125 ? '…' : '');
  tip.hidden = false;
  const left = Math.max(3, Math.min(x + 10, scaled.clientWidth - tip.offsetWidth - 3));
  const top = y + tip.offsetHeight + 16 > scaled.clientHeight ? Math.max(0, y - tip.offsetHeight - 12) : y + 12;
  place(tip, left, top);
}

function anchorButton(button, comment, kind, x, y) {
  button.type = 'button';
  button.dataset.thread = comment.id;
  button.setAttribute('aria-label', kind + ' ' + comment.number + ' by ' + comment.author_name);
  button.setAttribute('aria-pressed', String(selectedId === comment.id));
  button.addEventListener('click', () => openThread(comment, 'marker'));
  for (const event of ['mouseenter', 'focus']) button.addEventListener(event, () => showTip(comment, x, y));
  for (const event of ['mouseleave', 'blur']) button.addEventListener(event, () => { tip.hidden = true; });
}

function questionTip(question, x, y) {
  tip.textContent = 'Question — ' + question.prompt.slice(0, 140);
  tip.hidden = false;
  const left = Math.max(3, Math.min(x + 10, scaled.clientWidth - tip.offsetWidth - 3));
  const top = y + tip.offsetHeight + 16 > scaled.clientHeight ? Math.max(0, y - tip.offsetHeight - 12) : y + 12;
  place(tip, left, top);
}
function bindQuestion(button, question, x, y) {
  button.type = 'button';
  button.dataset.question = question.id;
  button.setAttribute('aria-label', 'Question. ' + question.prompt.slice(0, 160));
  button.setAttribute('aria-pressed', String(selectedQuestionId === question.id));
  button.addEventListener('click', () => openQuestion(question, 'marker'));
  for (const event of ['mouseenter', 'focus']) button.addEventListener(event, () => questionTip(question, x, y));
  for (const event of ['mouseleave', 'blur']) button.addEventListener(event, () => { tip.hidden = true; });
}
function renderQuestionMarkers(stage) {
  if (lane === 'feedback') return;
  const faqBadges = new Map();
  for (const question of questions) {
    if (question.visibility === 'dismissed') continue;
    if (question.answer?.kind === 'remove') continue;
    if (!!question.addressed !== (filters.status === 'resolved')) continue;
    const anchors = questionAnchors(question, config.review?.pageId, index ? index.text : '');
    anchors.forEach((anchor, position) => {
      if (anchor.kind === 'pin') {
        if (anchor.viewport && anchor.viewport !== viewport) return;
        const point = percentToPoint(anchor, dimensions);
        const x = Math.max(14, Math.min(scaled.clientWidth - 14, point.x * dimensions.scale));
        const y = Math.max(14, Math.min(scaled.clientHeight - 14, point.y * dimensions.scale));
        const button = add('button', markers, '?', 'marker question' + (question.addressed ? ' resolved' : '') + (pulseQuestionId === question.id ? ' question-pulse' : ''));
        place(button, x, y);
        bindQuestion(button, question, x, y);
        return;
      }
      const layout = highlightLayout(anchor, stage);
      const rectangles = layout.rectangles;
      rectangles.forEach((rect, offset) => {
        const fragment = add('button', markers, null, 'highlight-fragment question' + (pulseQuestionId === question.id ? ' question-pulse' : ''));
        place(fragment, rect.x, rect.y);
        Object.assign(fragment.style, { width: rect.width + 'px', height: rect.height + 'px' });
        bindQuestion(fragment, question, rect.x, rect.y);
        if (offset) fragment.tabIndex = -1;
      });
      const first = rectangles[0];
      if (first && position === 0) {
        const x = Math.max(14, Math.min(scaled.clientWidth - 14, first.x - 10));
        const y = Math.max(14, first.y + first.height / 2);
        const badge = add('button', markers, '?', 'marker question' + (question.addressed ? ' resolved' : '') + (pulseQuestionId === question.id ? ' question-pulse' : ''));
        place(badge, x, y);
        bindQuestion(badge, question, x, y);
        badge.tabIndex = -1;
      } else if (!first && layout.faq) {
        const header = layout.faq.header ?? layout.faq.item;
        const seen = faqBadges.get(header) ?? new Set();
        if (header && seen.has(question.id)) return;
        if (header) {
          seen.add(question.id);
          faqBadges.set(header, seen);
        }
        const point = faqHeaderPoint(layout.faq, stage);
        if (point) {
          const badge = add('button', markers, '?', 'marker question faq-question' + (question.addressed ? ' resolved' : '') + (pulseQuestionId === question.id ? ' question-pulse' : ''));
          place(badge, point.x, point.y);
          bindQuestion(badge, question, point.x, point.y);
        }
      }
    });
  }
}
function renderMarkers() {
  if (!markers || png) return;
  const focused = document.activeElement?.dataset.thread;
  const focusedQuestion = document.activeElement?.dataset.question;
  markers.replaceChildren();
  tip.hidden = true;
  const stage = scaled.getBoundingClientRect();
  const visible = lane === 'questions' ? [] : threads.filter(comment => !comment.deleted && matchesComment(comment, filters)
    && (!comment.mockup_viewport || comment.mockup_viewport === viewport));
  function pin(anchor, comment) {
    const point = percentToPoint(anchor, dimensions);
    const x = Math.max(14, Math.min(scaled.clientWidth - 14, point.x * dimensions.scale));
    const y = Math.max(14, Math.min(scaled.clientHeight - 14, point.y * dimensions.scale));
    const asking = !comment && adding === 'question';
    const button = add(comment ? 'button' : 'span', markers, asking ? '?' : (comment?.number ?? threads.filter(thread => thread.number).length + 1),
      'marker' + (comment ? comment.resolved_at ? ' resolved' : '' : ' pending') + (asking ? ' question' : ''));
    place(button, x, y);
    if (comment) anchorButton(button, comment, 'Pin', x, y);
  }
  function highlight(anchor, comment) {
    const layout = highlightLayout(anchor, stage);
    const rectangles = layout.rectangles;
    for (const [i, rect] of rectangles.entries()) {
      const fragment = add(comment ? 'button' : 'span', markers, null, 'highlight-fragment' + (comment ? '' : ' pending') + (!comment && adding === 'question' ? ' question' : ''));
      place(fragment, rect.x, rect.y);
      Object.assign(fragment.style, { width: rect.width + 'px', height: rect.height + 'px' });
      if (comment) {
        anchorButton(fragment, comment, 'Highlight', rect.x, rect.y);
        if (i) fragment.tabIndex = -1;
      }
    }
    const first = rectangles[0];
    if (first && comment) {
      const x = Math.max(14, Math.min(scaled.clientWidth - 14, first.x - 10));
      const y = Math.max(14, first.y + first.height / 2);
      const badge = add('button', markers, comment.number, 'marker' + (comment.resolved_at ? ' resolved' : ''));
      place(badge, x, y);
      anchorButton(badge, comment, 'Highlight', x, y);
      badge.tabIndex = -1;
    } else if (!first && comment && layout.faq) {
      const point = faqHeaderPoint(layout.faq, stage);
      if (point) {
        const badge = add('button', markers, comment.number, 'marker' + (comment.resolved_at ? ' resolved' : ''));
        place(badge, point.x, point.y);
        anchorButton(badge, comment, 'Highlight', point.x, point.y);
      }
    }
  }
  for (const comment of visible) {
    if (comment.anchor_kind === 'pin') pin({ xPct: comment.mockup_x_pct, yPct: comment.mockup_y_pct }, comment);
    if (comment.anchor_kind === 'highlight') highlight(highlightRanges.get(comment.id), comment);
  }
  renderQuestionMarkers(stage);
  if (pending?.kind === 'pin' && pending.viewport === viewport) pin(pending);
  if (pending?.kind === 'highlight') highlight(pending);
  pulseQuestionId = null;
  if (focused) focus([...markers.children].find(node => node.dataset.thread === focused));
  else if (focusedQuestion) focus([...markers.children].find(node => node.dataset.question === focusedQuestion));
}

function probe(x, y) {
  // The measurement copy is the only tree we can read. Show it for hit-testing
  // without leaving it interactive or visible afterward.
  if (!shadow?.elementsFromPoint) return null;
  const previous = {
    visibility: measurement.style.visibility,
    opacity: measurement.style.opacity,
    pointerEvents: measurement.style.pointerEvents,
    inert: measurement.inert,
    layer: hitLayer.style.pointerEvents,
  };
  measurement.style.visibility = 'visible';
  measurement.style.opacity = '0';
  measurement.style.pointerEvents = 'auto';
  measurement.inert = false;
  hitLayer.style.pointerEvents = 'none';
  try {
    return shadow.elementsFromPoint(x, y).find(node => body.contains(node)) ?? null;
  } finally {
    measurement.style.visibility = previous.visibility;
    measurement.style.opacity = previous.opacity;
    measurement.style.pointerEvents = previous.pointerEvents;
    measurement.inert = previous.inert;
    hitLayer.style.pointerEvents = previous.layer;
  }
}

function nearestPath(x, y) {
  const target = probe(x, y);
  return target ? elementPath(target, body) : null;
}

// Browse clicks never enter the sandboxed frame (that would navigate links).
// A summary toggles its details here, and the same open state is written into
// the frame document so the visible page grows with the measured height.
function mirrorDetails(details) {
  const steps = [];
  for (let node = details; node && node !== body; node = node.parentElement) {
    steps.unshift(Array.prototype.indexOf.call(node.parentElement.children, node));
  }
  let twin = source?.body;
  for (const index of steps) twin = twin?.children[index];
  if (twin?.localName === 'details') twin.open = details.open;
  if (!source) return;
  // Keep the measurement copy painted over the frame until the rewritten
  // document loads, so the page does not flash empty when a section opens.
  measurement.classList.add('revealing');
  frame.srcdoc = '<!doctype html>' + source.documentElement.outerHTML;
}

function toggleDetails(details) {
  details.open = !details.open;
  mirrorDetails(details);
  scheduleHighlightSync();
}

function readSelection() {
  if (mode !== 'highlight' || !index) return;
  const current = shadow.getSelection?.() ?? window.getSelection();
  const native = current?.getComposedRanges?.({ shadowRoots: [shadow] })[0]
    ?? (current?.rangeCount ? current.getRangeAt(0) : null);
  selection = null;
  if (native && body.contains(native.startContainer) && body.contains(native.endContainer)) {
    const offset = (node, position) => {
      const range = document.createRange();
      range.setStart(body, 0);
      range.setEnd(node, position);
      return Array.from(range.toString()).length;
    };
    selection = highlightAnchor(index.text, offset(native.startContainer, native.startOffset), offset(native.endContainer, native.endOffset));
  }
  get('text-done').disabled = !selection;
}

function clearSelection() {
  selection = null;
  if (mode === 'highlight') {
    (shadow?.getSelection?.() ?? window.getSelection())?.removeAllRanges?.();
    window.getSelection()?.removeAllRanges();
  }
  if (get('text-done')) get('text-done').disabled = true;
}
function announce(message) {
  const status = get('comment-status');
  if (status) status.textContent = message;
}
function showError(message = '') {
  const error = get('comment-error');
  if (!error) return;
  error.hidden = !message;
  error.textContent = message;
}
async function requestJson(url, options) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}
const post = (url, data) => requestJson(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});
function statusFor(comment) {
  if (comment.deleted) return ['Deleted', 'deleted'];
  if (comment.anchor_kind === 'highlight' && !highlightRanges.get(comment.id)) return ['Orphaned', 'orphaned'];
  return comment.resolved_at ? ['Resolved', 'resolved'] : ['Open', 'open'];
}
function addStatus(comment, parent) {
  const [label, status] = statusFor(comment);
  add('span', parent, label, 'chip ' + status);
}
function pageLabel(question) {
  if (!question.mockupPageId) return 'All pages';
  const title = (config.review.pages || []).find(page => page.id === question.mockupPageId)?.title;
  return title ? 'On ' + title : 'Another page';
}
function pageText() {
  return index ? index.text : '';
}
function questionsOnPage() {
  return questions.filter(question => questionVisibleOnPage(
    question, config.review?.pageId, pageText(), config.review?.pageTexts,
  ));
}
function publishQuestionState() {
  if (window.parent === window) return;
  window.parent.postMessage({
    source: 'seo-ops-mockup',
    type: 'question-state',
    questions: questions.map(question => ({
      id: question.id,
      mockupPageId: question.mockupPageId,
      addressed: !!question.addressed,
      visibility: question.visibility,
      answer: question.answer,
    })),
  }, window.location.origin);
}
function revealReplyBox() {
  const target = detail.querySelector('form') || detail.querySelector('textarea') || detail;
  if (!target || !sidebar) return;
  const view = sidebar.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  if (rect.height && (rect.top < view.top || rect.bottom > view.bottom || rect.top < view.top + 8)) {
    const next = sidebar.scrollTop + (rect.top - view.top) - 8;
    sidebar.scrollTop = Math.max(0, next);
  }
  const again = target.getBoundingClientRect();
  const bounds = sidebar.getBoundingClientRect();
  if (again.bottom > bounds.bottom) sidebar.scrollTop += again.bottom - bounds.bottom + 8;
}
function syncLane() {
  for (const name of ['all', 'questions', 'feedback']) pressed('lane-' + name, lane === name);
  const count = questionsOnPage().filter(question => questionNeedsAttention(question)).length;
  const badge = get('question-open-count');
  if (badge) {
    badge.textContent = count ? String(count) : '';
    badge.hidden = !count;
  }
}
function renderQuestionCards() {
  if (lane === 'feedback') return 0;
  let count = 0;
  for (const question of questionsOnPage()) {
    if (question.visibility === 'dismissed' && clientReview) continue;
    if (!!question.addressed !== (filters.status === 'resolved')) continue;
    count += 1;
    const button = add('button', list, null, 'thread-card question' + (question.visibility === 'dismissed' ? ' hidden-question' : ''));
    button.type = 'button';
    button.dataset.question = question.id;
    button.setAttribute('aria-pressed', String(question.id === selectedQuestionId));
    const meta = add('span', button, null, 'meta');
    add('span', meta, 'Question', 'chip kind-question');
    addStatus({ resolved_at: question.addressed ? '1' : null, anchor_kind: 'page', deleted: false }, meta);
    if (question.answer?.kind === 'remove') add('span', meta, 'Not needed', 'chip');
    if (question.visibility === 'dismissed') add('span', meta, 'Hidden', 'chip');
    add('span', button, question.prompt, 'excerpt');
    const threadCount = questionMessages(question).length;
    add('small', button, pageLabel(question) + ' · ' + threadCount + (threadCount === 1 ? ' reply' : ' replies'));
    button.addEventListener('click', () => openQuestion(question, 'list'));
  }
  return count;
}
function renderList() {
  if (!list) return;
  list.replaceChildren();
  syncLane();
  const questionCount = renderQuestionCards();
  const shown = lane === 'questions' ? [] : threads.filter(comment => matchesComment(comment, filters));
  const feedbackCount = threads.filter(comment => !comment.deleted).length;
  const visibleQuestions = questionsOnPage().filter(question => questionNeedsAttention(question)).length;
  get('comment-count').textContent = String(feedbackCount + visibleQuestions);
  get('comment-count').hidden = false;
  for (const comment of shown) {
    const button = add('button', list, null, 'thread-card');
    button.type = 'button';
    button.dataset.thread = comment.id;
    button.setAttribute('aria-pressed', String(comment.id === selectedId));
    const meta = add('span', button, null, 'meta');
    if (comment.number) add('span', meta, comment.number, 'number');
    add('strong', meta, comment.author_name);
    addStatus(comment, meta);
    if (comment.deleted) button.classList.add('deleted');
    if (comment.quote) add('q', button, comment.quote);
    add('span', button, comment.deleted ? 'Comment deleted' : comment.body, 'excerpt');
    const kind = comment.anchor_kind === 'page' ? 'General' : comment.anchor_kind === 'pin' ? 'Pin' : 'Highlight';
    const device = comment.mockup_viewport ? ' · ' + viewportLabel(comment.mockup_viewport) : '';
    const replies = repliesByThread.get(comment.id)?.length ?? 0;
    add('small', button, kind + device + ' · ' + when(comment.created_at) + ' · ' + replies + (replies === 1 ? ' reply' : ' replies'));
    const elsewhere = !comment.deleted && otherViewport(comment, viewport);
    if (elsewhere) {
      add('span', button, 'Shown on ' + viewportLabel(elsewhere) + ' only · click to view', 'elsewhere');
      button.setAttribute('aria-description', 'Switches to ' + viewportLabel(elsewhere) + ' view');
    }
    button.addEventListener('click', () => openThread(comment, 'list'));
  }
  if (!shown.length && !questionCount) {
    const empty = add('p', list, lane === 'questions'
      ? (questionsFailed ? 'Questions could not be loaded.' : 'No questions here.')
      : loadFailed ? 'Comments could not be loaded.' : filters.status === 'resolved' ? 'No resolved comments.' : 'No comments yet.');
    empty.id = 'empty';
    if (loadFailed || questionsFailed) add('button', list, 'Retry').addEventListener('click', () => { showError(); void loadThreads(); });
  }
}

function renderQuestionDetail() {
  const question = questions.find(entry => entry.id === selectedQuestionId);
  detail.replaceChildren();
  detail.hidden = !question || !!pending;
  sidebar.insertBefore(detail, list);
  if (list) list.hidden = !detail.hidden;
  if (detail.hidden || !question) {
    if (list) list.hidden = false;
    return;
  }
  const heading = add('div', detail, null, 'heading');
  add('span', heading, 'Question', 'chip kind-question');
  const back = add('button', heading, 'Back to list');
  back.type = 'button';
  back.addEventListener('click', () => {
    selectedQuestionId = null;
    if (list) list.hidden = false;
    renderAll();
    focus([...list.children].find(node => node.dataset.question === question.id));
  });
  add('small', detail, pageLabel(question));
  renderQuestionPrompt(question);
  if (question.quote) {
    const quote = add('blockquote', detail, question.quote, 'question-quote');
    quote.className = 'question-quote';
  }
  if (question.answer?.kind === 'remove') add('p', detail, 'We’ll leave this out.');
  for (const entry of questionMessages(question)) {
    const reply = add('div', detail, null, 'reply');
    const who = entry.role === 'staff' ? (clientReview ? 'Our team' : 'Team') : (clientReview ? 'You' : 'Client');
    add('strong', reply, who);
    if (entry.at) add('small', reply, ' · ' + when(entry.at));
    add('p', reply, entry.body);
  }
  const actions = add('div', detail, null, 'actions');
  const locked = !!config.review.locked || question.visibility === 'dismissed';
  const canAnswer = !config.review.locked && question.visibility !== 'dismissed' && (clientReview || (staffMode && canWrite));
  if (canAnswer && question.answer?.kind === 'remove') {
    const undo = add('button', actions, 'Undo');
    undo.type = 'button';
    undo.addEventListener('click', () => void saveQuestion(question, clientReview ? { kind: 'clear' } : { action: 'clear' }));
  } else if (canAnswer && clientReview) {
    const form = add('form', detail);
    const reply = add('textarea', form);
    reply.rows = 3;
    reply.maxLength = 2000;
    reply.required = true;
    reply.setAttribute('aria-label', 'Your reply');
    reply.placeholder = question.answer || question.replies?.length ? 'Add a follow-up' : 'Your answer';
    const row = add('div', form, null, 'actions');
    const send = add('button', row, question.answer || question.replies?.length ? 'Send reply' : 'Send answer', 'primary');
    send.type = 'submit';
    const remove = add('button', row, 'Not needed');
    remove.type = 'button';
    remove.addEventListener('click', () => void saveQuestion(question, { kind: 'remove' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const body = reply.value.trim();
      if (!body) return;
      const followUp = question.answer?.kind === 'answer' || (question.replies && question.replies.length);
      void saveQuestion(question, followUp ? { kind: 'reply', body } : { kind: 'answer', body });
    });
  }
  if (staffMode && canWrite && !locked && question.answer?.kind !== 'remove') {
    if (question.answer || (question.replies && question.replies.length)) {
      const resolve = add('button', actions, question.addressed ? 'Reopen' : 'Mark addressed');
      resolve.type = 'button';
      resolve.addEventListener('click', () => void saveQuestion(question, { action: question.addressed ? 'reopen' : 'address' }));
    }
    const form = add('form', detail);
    const reply = add('textarea', form);
    reply.rows = 2;
    reply.maxLength = 2000;
    reply.required = true;
    reply.setAttribute('aria-label', 'Reply');
    const row = add('div', form, null, 'actions');
    const send = add('button', row, 'Reply', 'primary');
    send.type = 'submit';
    const remove = add('button', row, 'Not needed');
    remove.type = 'button';
    remove.addEventListener('click', () => void saveQuestion(question, { action: 'remove' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (reply.value.trim()) void saveQuestion(question, { action: 'reply', body: reply.value.trim() });
    });
  }
  if (staffMode && canWrite) {
    const hide = add('button', actions, question.visibility === 'dismissed' ? 'Show to client' : 'Hide');
    hide.type = 'button';
    hide.addEventListener('click', () => void saveQuestion(question, { action: question.visibility === 'dismissed' ? 'include' : 'dismiss' }));
  }
}
function cancelQuestionEdit() {
  editingQuestionId = null;
  editDraft = '';
  editError = '';
}
function renderQuestionPrompt(question) {
  const row = add('div', detail, null, 'question-prompt');
  if (staffMode && canWrite && editingQuestionId === question.id) {
    const wording = add('textarea', row);
    wording.value = editDraft;
    wording.maxLength = 500;
    wording.rows = 3;
    wording.setAttribute('aria-label', 'Question wording');
    const tools = add('div', row, null, 'actions');
    const save = add('button', tools, 'Save', 'primary save-prompt');
    save.type = 'button';
    const cancel = add('button', tools, 'Cancel');
    cancel.type = 'button';
    const syncSave = () => {
      const next = wording.value.trim();
      save.disabled = busy || !next || next === question.prompt;
    };
    wording.addEventListener('input', () => {
      editDraft = wording.value;
      editError = '';
      const error = row.querySelector('.question-edit-error');
      if (error) error.remove();
      syncSave();
    });
    wording.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelQuestionEdit();
        renderAll();
        focus(detail.querySelector('[data-edit-question]'));
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (!save.disabled) save.click();
      }
    });
    save.addEventListener('click', () => {
      const next = wording.value.trim();
      if (!next || next === question.prompt) return;
      void saveQuestion(question, { action: 'edit', body: next });
    });
    cancel.addEventListener('click', () => {
      cancelQuestionEdit();
      renderAll();
      focus(detail.querySelector('[data-edit-question]'));
    });
    if (editError) add('p', row, editError, 'question-edit-error');
    syncSave();
    queueMicrotask(() => focus(wording));
    return;
  }
  add('p', row, question.prompt);
  if (staffMode && canWrite) {
    const edit = add('button', row, 'Edit', 'quiet');
    edit.type = 'button';
    edit.dataset.editQuestion = question.id;
    edit.addEventListener('click', () => {
      editingQuestionId = question.id;
      editDraft = question.prompt;
      editError = '';
      renderAll();
    });
  }
}
function renderDetail() {
  if (!detail) return;
  if (selectedQuestionId) {
    renderQuestionDetail();
    return;
  }
  if (list) list.hidden = false;
  const comment = threads.find(entry => entry.id === selectedId);
  detail.replaceChildren();
  detail.hidden = !comment || !!pending;
  const card = selectedId && [...list.children].find(node => node.dataset.thread === selectedId);
  if (!detail.hidden && card) card.after(detail);
  else sidebar.insertBefore(detail, list);
  if (detail.hidden) return;
  const heading = add('div', detail, null, 'heading');
  add('strong', heading, (comment.number ? '#' + comment.number + ' · ' : '') + comment.author_name);
  addStatus(comment, heading);
  add('small', detail, when(comment.created_at));
  const elsewhere = !comment.deleted && otherViewport(comment, viewport);
  if (elsewhere) {
    const notice = add('p', detail, 'This pin is shown on ' + viewportLabel(elsewhere) + ' only. ', 'elsewhere');
    const show = add('button', notice, 'Switch to ' + viewportLabel(elsewhere));
    show.type = 'button';
    show.dataset.switchViewport = elsewhere;
    show.addEventListener('click', () => openThread(comment, 'list'));
  }
  if (comment.deleted) add('p', detail, 'Comment deleted', 'deleted-note');
  else {
    if (comment.quote) add('blockquote', detail, comment.quote);
    add('p', detail, comment.body);
  }
  for (const entry of repliesByThread.get(comment.id) ?? []) {
    const reply = add('div', detail, null, 'reply');
    add('strong', reply, entry.author_name);
    add('small', reply, ' · ' + when(entry.created_at));
    add('p', reply, entry.body);
    deleteControl(reply, entry);
  }
  const actions = add('div', detail, null, 'actions');
  if (canWrite && !comment.deleted && !clientReview) {
    const resolve = add('button', actions, comment.resolved_at ? 'Reopen' : 'Resolve');
    resolve.addEventListener('click', () => void act(comment, comment.resolved_at ? 'reopen' : 'resolve'));
  }
  const close = add('button', actions, 'Close thread');
  close.addEventListener('click', () => {
    selectedId = null;
    renderAll();
    focus([...list.children].find(node => node.dataset.thread === comment.id));
  });
  deleteControl(actions, comment);
  if (canWrite && !comment.deleted && !clientReview) {
    const form = add('form', detail);
    const reply = add('textarea', form);
    reply.rows = 2;
    reply.maxLength = 2000;
    reply.required = true;
    reply.setAttribute('aria-label', 'Reply');
    const send = add('button', form, 'Reply');
    send.type = 'submit';
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (reply.value.trim()) void act(comment, 'reply', reply.value.trim());
    });
  }
}

// Migration 157: authors can delete their own comments, after a confirm step.
function deleteControl(parent, comment) {
  if (!canWrite || !comment.mine || comment.deleted) return;
  const label = comment.parent_id ? 'reply' : 'comment';
  if (confirmingId !== comment.id) {
    const start = add('button', parent, 'Delete');
    start.type = 'button';
    start.dataset.delete = comment.id;
    start.setAttribute('aria-label', 'Delete your ' + label);
    start.addEventListener('click', () => {
      confirmingId = comment.id;
      renderDetail();
      focus(detail.querySelector('[data-confirm-delete]'));
    });
    return;
  }
  const box = add('span', parent, null, 'confirm-delete');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Delete your ' + label + '?');
  add('span', box, 'Delete this ' + label + '? It will be hidden for everyone. ');
  const yes = add('button', box, 'Delete ' + label, 'danger');
  yes.type = 'button';
  yes.dataset.confirmDelete = comment.id;
  yes.addEventListener('click', () => void act(comment, 'delete'));
  const no = add('button', box, 'Cancel');
  no.type = 'button';
  no.addEventListener('click', () => {
    confirmingId = null;
    renderDetail();
    focus(detail.querySelector('[data-delete="' + comment.id + '"]'));
  });
}

function renderAll() {
  renderList();
  renderDetail();
  renderMarkers();
}
function closeComposer() {
  pending = null;
  if (composer) {
    composer.hidden = true;
    get('comment-body').value = '';
  }
}
function setAdding(next) {
  adding = next === 'question' ? 'question' : 'note';
  pressed('kind-note', adding === 'note');
  pressed('kind-question', adding === 'question');
  const done = get('text-done');
  if (done) done.textContent = adding === 'question' ? 'Ask about selection' : 'Comment on selection';
  const body = get('comment-body');
  if (body) body.maxLength = adding === 'question' ? 500 : 4000;
  const general = get('general-tool');
  if (general && !clientReview) general.textContent = adding === 'question' ? 'Ask a question' : 'Add general';
  const submit = composer?.querySelector('button[type="submit"]');
  if (submit) submit.textContent = adding === 'question' ? 'Ask question' : 'Post comment';
  setMode(mode);
}
function openComposer(anchor) {
  if (busy) return;
  pending = anchor;
  selectedId = null;
  selectedQuestionId = null;
  const asking = adding === 'question';
  get('composer-title').textContent = asking
    ? 'Question for the client'
    : anchor.kind === 'pin' ? 'New pin' : anchor.kind === 'highlight' ? 'New highlight' : 'New general comment';
  const quote = get('composer-quote');
  quote.hidden = !anchor.quote;
  quote.textContent = anchor.quote || '';
  composer.hidden = false;
  showError();
  renderAll();
  reveal(composer);
  focus(get('comment-body'));
}
function normalizeQuestion(row) {
  const answerKind = row.answer?.kind || row.answerKind;
  return {
    ...row,
    visibility: row.visibility === 'dismissed' ? 'dismissed' : 'client',
    addressed: row.addressed === true || !!row.addressedAt,
    blank: typeof row.blank === 'string' ? row.blank : null,
    mockupPageId: row.mockupPageId || null,
    anchorKind: row.anchorKind === 'highlight' || row.anchorKind === 'pin' ? row.anchorKind : null,
    answer: answerKind === 'answer' || answerKind === 'remove'
      ? { kind: answerKind, body: answerKind === 'answer' ? (row.answer?.body ?? row.answerBody ?? null) : null }
      : null,
    replies: Array.isArray(row.replies) ? row.replies : [],
  };
}
async function loadQuestions() {
  if (!config.review?.questionsUrl) { questions = []; return; }
  try {
    const payload = await requestJson(config.review.questionsUrl);
    questions = (Array.isArray(payload.questions) ? payload.questions : []).map(normalizeQuestion);
    questionsFailed = false;
    publishQuestionState();
  } catch (cause) {
    questionsFailed = true;
    if (!loadFailed) showError(cause.message);
  }
}
async function saveQuestion(question, body) {
  if (busy || !config.review?.questionsUrl) return;
  setBusy(true);
  showError();
  try {
    const payload = body.action === 'edit'
      ? { action: 'edit', questionId: question.id, prompt: body.body }
      : body.action
        ? { action: body.action, questionId: question.id, ...(body.body ? { body: body.body } : {}) }
        : { questionId: question.id, kind: body.kind, ...(body.body ? { body: body.body } : {}) };
    if (body.action === 'edit') {
      await requestJson(config.review.questionsUrl, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: question.id, prompt: body.body }),
      });
    } else {
      await post(config.review.questionsUrl, payload);
    }
    await loadQuestions();
    setBusy(false);
    if (body.action === 'edit') cancelQuestionEdit();
    if (body.action === 'address') {
      filters.status = 'resolved';
      if (get('status-filter')) get('status-filter').value = 'resolved';
    }
    if (body.action === 'reopen' || body.kind === 'clear' || body.action === 'clear' || body.kind === 'answer' || body.kind === 'reply') {
      filters.status = 'open';
      if (get('status-filter')) get('status-filter').value = 'open';
    }
    publishQuestionState();
    renderAll();
    const restored = body.kind === 'clear' || body.action === 'clear';
    const removed = body.kind === 'remove' || body.action === 'remove';
    announce(restored ? 'Restored.' : removed ? 'Marked as not needed. Undo is available.' : 'Saved.');
    revealReplyBox();
    focus(detail.querySelector(removed || restored ? 'button' : 'textarea') || detail.querySelector('button'));
  } catch (cause) {
    setBusy(false);
    if (body.action === 'edit') {
      editError = cause.message;
      renderAll();
    } else {
      showError(cause.message);
    }
  } finally {
    setBusy(false);
  }
}
function openQuestion(question, origin) {
  if (busy) return;
  if (question.mockupPageId && config.review?.pageId && question.mockupPageId !== config.review.pageId) {
    window.parent.postMessage({
      source: 'seo-ops-mockup', type: 'open-question', pageId: question.mockupPageId, questionId: question.id,
    }, window.location.origin);
    return;
  }
  closeComposer();
  confirmingId = null;
  cancelQuestionEdit();
  selectedId = null;
  selectedQuestionId = question.id;
  filters.status = question.addressed ? 'resolved' : 'open';
  if (get('status-filter')) get('status-filter').value = filters.status;
  if (lane === 'feedback') lane = 'all';
  if (origin === 'list') pulseQuestionId = question.id;
  showError();
  revealQuestionFaq(question);
  renderAll();
  if (sidebar) sidebar.scrollTop = 0;
  revealReplyBox();
  const card = [...list.children].find(node => node.dataset.question === question.id);
  const marker = markers && [...markers.children].find(node => node.dataset.question === question.id);
  if (origin === 'marker') {
    focus(detail.querySelector('textarea') || card);
  } else if (marker) {
    reveal(marker);
    focus(detail.querySelector('textarea') || marker);
  } else {
    focus(detail.querySelector('textarea') || card);
  }
}
function openThread(comment, origin) {
  if (busy) return;
  closeComposer();
  confirmingId = null;
  selectedQuestionId = null;
  const next = selectComment(comment, viewport);
  selectedId = next.id;
  filters.status = next.status;
  get('status-filter').value = next.status;
  if (!matchesComment(comment, filters)) {
    filters.kind = 'all';
    get('kind-filter').value = 'all';
  }
  showError();
  if (origin === 'list' && comment.anchor_kind !== 'page' && frame) {
    viewport = next.viewport;
    png = false;
    updatePreview();
  }
  renderAll();
  const card = [...list.children].find(node => node.dataset.thread === selectedId);
  if (origin === 'marker') {
    reveal(card);
    focus(card);
  } else {
    const marker = markers && [...markers.children].find(node => node.dataset.thread === selectedId);
    if (marker) reveal(marker);
    if (!marker && comment.anchor_kind !== 'page' && frame && (comment.anchor_kind === 'pin' || highlightRanges.get(comment.id))) {
      reveal(card);
      focus(card);
    } else {
      focus(marker ?? detail.querySelector('button'));
    }
  }
}

async function loadThreads() {
  if (!commentsUrl && !config.review?.questionsUrl) return;
  if (commentsUrl) {
    try {
    comments = (await requestJson(commentsUrl)).comments;
    threads = numberedComments(comments);
    repliesByThread = new Map();
    for (const comment of comments) {
      if (!comment.parent_id) continue;
      const replies = repliesByThread.get(comment.parent_id) ?? [];
      replies.push(comment);
      repliesByThread.set(comment.parent_id, replies);
    }
    highlightRanges.clear();
    for (const comment of threads) {
      if (comment.anchor_kind !== 'highlight' || comment.deleted) continue;
      highlightRanges.set(comment.id, index ? reanchorHighlight(index.text, {
        start: comment.range_start, end: comment.range_end, quote: comment.quote,
        prefix: comment.quote_prefix ?? '', suffix: comment.quote_suffix ?? '',
      }) : null);
    }
    loadFailed = false;
    } catch (cause) {
      loadFailed = true;
      showError(cause.message);
    }
  }
  await loadQuestions();
  renderAll();
  if (!didFocus && config.review?.focus) {
    didFocus = true;
    const question = questions.find(item => item.id === config.review.focus);
    if (question) openQuestion(question, 'list');
  }
}
function setBusy(value) {
  busy = value;
  for (const node of sidebar.querySelectorAll('#composer button, #thread-detail button')) node.disabled = value;
}
async function act(comment, action, reply) {
  if (busy) return;
  setBusy(true);
  showError();
  try {
    const scrollTop = sidebar.scrollTop;
    const before = [...list.children].findIndex(node => node.dataset.thread === comment.id);
    await post(endpoint + '/' + comment.id, { action, reply });
    await loadThreads();
    setBusy(false);
    const updated = threads.find(entry => entry.id === comment.id);
    if (action === 'delete') {
      confirmingId = null;
      const label = comment.parent_id ? 'Reply deleted.' : 'Comment deleted.';
      if (!comment.parent_id && !updated) {
        // The thread is gone; keep the list in place and move to the next card.
        selectedId = null;
        renderAll();
        sidebar.scrollTop = scrollTop;
        const cards = [...list.children].filter(node => node.dataset.thread);
        announce(label);
        focus(cards[Math.min(Math.max(before, 0), cards.length - 1)] ?? get('status-filter'));
      } else {
        renderAll();
        announce(label);
        focus(detail.querySelector('button'));
      }
    } else if (action !== 'reply' && updated && !matchesComment(updated, filters)) {
      // Keep the chosen filter: the thread leaves this list in place.
      selectedId = null;
      renderAll();
      sidebar.scrollTop = scrollTop;
      announce(action === 'resolve' ? 'Comment resolved. Find it under Resolved.' : 'Comment reopened. Find it under Open.');
      const cards = [...list.children].filter(node => node.dataset.thread);
      focus(cards[Math.min(Math.max(before, 0), cards.length - 1)] ?? get('status-filter'));
    } else {
      announce(action === 'resolve' ? 'Comment resolved.' : action === 'reopen' ? 'Comment reopened.' : 'Reply posted.');
      focus(detail.querySelector(action === 'reply' ? 'textarea' : 'button'));
    }
  } catch (cause) {
    showError(cause.message);
  } finally {
    setBusy(false);
  }
}

for (const choice of Object.keys(viewportWidths)) get(choice).addEventListener('click', () => {
  if (viewport !== choice) {
    viewport = choice;
    setMode(mode);
    pane.scrollTop = 0;
    updatePreview();
    renderList();
    renderDetail();
  }
});
get('html')?.addEventListener('click', () => { png = false; updatePreview(); });
get('png')?.addEventListener('click', () => { png = true; setMode('browse'); updatePreview(); });
get('pin-tool')?.addEventListener('click', () => setMode(mode === 'pin' ? 'browse' : 'pin', true));
get('text-tool')?.addEventListener('click', () => setMode(mode === 'highlight' ? 'browse' : 'highlight', true));
get('text-done')?.addEventListener('pointerdown', event => event.preventDefault());
get('text-done')?.addEventListener('click', () => {
  if (selection) {
    const { start, end, quote } = selection;
    openComposer({ kind: 'highlight', start, end, quote });
  }
});
document.addEventListener('selectionchange', readSelection);
measurement?.addEventListener('pointerup', readSelection);
measurement?.addEventListener('keyup', readSelection);
measurement?.addEventListener('click', event => {
  if (mode === 'highlight') event.preventDefault();
});
document.addEventListener('keydown', event => {
  if (pending && !busy && event.key === 'Escape' && !event.isComposing
    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    event.preventDefault();
    cancelComposer();
    return;
  }
  const next = commentShortcut(event, mode, canWrite && !!frame && !png);
  if (next) {
    event.preventDefault();
    setMode(next, true);
  }
});
frame?.addEventListener('load', () => measurement.classList.remove('revealing'));
scaled?.addEventListener('click', event => {
  if (mode !== 'browse' || png || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (event.target !== scaled && event.target !== frame) return;
  const hit = probe(event.clientX, event.clientY);
  const summary = hit?.closest('summary');
  const details = summary?.parentElement;
  if (details?.localName === 'details' && body.contains(details)) {
    toggleDetails(details);
    return;
  }
  const faq = enclosingFaq(hit, body);
  if (faq && faq.kind !== 'details') toggleFaq(faq);
});
hitLayer?.addEventListener('click', event => {
  if (mode !== 'pin') return;
  const stage = scaled.getBoundingClientRect();
  const point = { x: (event.clientX - stage.left) / dimensions.scale, y: (event.clientY - stage.top) / dimensions.scale };
  openComposer({ kind: 'pin', viewport, ...pointToPercent(point, dimensions), selector: nearestPath(event.clientX, event.clientY) });
});
get('general-tool')?.addEventListener('click', () => openComposer({ kind: 'page' }));
function cancelComposer() {
  const tool = pending?.kind === 'page' ? 'general-tool' : pending?.kind === 'pin' ? 'pin-tool' : 'text-tool';
  closeComposer();
  renderAll();
  focus(get(tool));
}
get('cancel-comment')?.addEventListener('click', cancelComposer);
composer?.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !pending || !get('comment-body').value.trim()) return;
  setBusy(true);
  showError();
  try {
    if (adding === 'question' && config.review?.questionsUrl) {
      const prompt = get('comment-body').value.trim();
      const anchor = pending.kind === 'page' ? undefined : {
        kind: pending.kind,
        ...(pending.kind === 'pin' ? { viewport: pending.viewport, xPct: pending.xPct, yPct: pending.yPct, selector: pending.selector } : {}),
        ...(pending.kind === 'highlight' ? { start: pending.start, end: pending.end, quote: pending.quote } : {}),
      };
      const result = await post(config.review.questionsUrl, {
        action: 'place', prompt, mockupPageId: pending.kind === 'page' ? null : config.review.pageId, ...(anchor ? { anchor } : {}),
      });
      closeComposer();
      clearSelection();
      await loadQuestions();
      setBusy(false);
      const question = questions.find(item => item.id === result.questionId);
      if (question) openQuestion(question, 'list');
      else renderAll();
      return;
    }
    const result = await post(endpoint, {
      versionId: config.review.versionId,
      body: get('comment-body').value.trim(),
      anchor: pending.kind === 'page' ? undefined : pending,
      ...(config.review.pageId ? { pageId: config.review.pageId } : {}),
    });
    closeComposer();
    clearSelection();
    await loadThreads();
    const comment = threads.find(entry => entry.id === result.id);
    if (comment) {
      setBusy(false);
      openThread(comment, 'list');
    }
  } catch (cause) {
    showError(cause.message);
  } finally {
    setBusy(false);
  }
});
for (const name of ['all', 'questions', 'feedback']) {
  get('lane-' + name)?.addEventListener('click', () => {
    lane = name;
    if (lane === 'feedback') selectedQuestionId = null;
    if (lane === 'questions') selectedId = null;
    if (selectedId && !threads.some(comment => comment.id === selectedId && matchesComment(comment, filters))) selectedId = null;
    renderAll();
  });
}
get('kind-note')?.addEventListener('click', () => setAdding('note'));
get('kind-question')?.addEventListener('click', () => setAdding('question'));
for (const key of Object.keys(filters)) get(key + '-filter')?.addEventListener('change', event => {
  filters = { ...filters, [key]: event.target.value };
  if (!threads.some(comment => comment.id === selectedId && matchesComment(comment, filters))) selectedId = null;
  renderAll();
});
if (frame && typeof ResizeObserver !== 'undefined') {
  const observer = new ResizeObserver(queueResize);
  for (const node of [pane, html, body]) observer.observe(node);
  // Images and fonts can move text while leaving the total height unchanged.
  shadow.addEventListener('load', queueResize, true);
  document.fonts?.addEventListener('loadingdone', queueResize);
}
updatePreview();
if (sidebar) void loadThreads();
