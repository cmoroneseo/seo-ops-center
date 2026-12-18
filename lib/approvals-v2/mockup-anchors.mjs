// Shared by the browser viewer and the staff comment route.
// Offsets count Unicode code points, matching PostgreSQL char_length.
export const viewportWidths = { desktop: 1440, mobile: 390 };

export function pointToPercent({ x, y }, { width, height }) {
  const percent = (coordinate, size) => Math.round(Math.max(0, Math.min(100, coordinate / size * 100)) * 1e6) / 1e6;
  return { xPct: percent(x, width), yPct: percent(y, height) };
}

export function percentToPoint({ xPct, yPct }, { width, height }) {
  return { x: xPct * width / 100, y: yPct * height / 100 };
}

export function elementPath(element, root) {
  const steps = [];
  for (let node = element; node && node !== root; node = node.parentElement) {
    if (!root.contains(node)) return null;
    if (/^[A-Za-z_][\w-]{0,79}$/.test(node.id) && root.querySelectorAll('#' + node.id).length === 1) {
      steps.unshift('#' + node.id);
      break;
    }
    const tag = node.localName.toLowerCase();
    let index = 1;
    for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === node.localName) index++;
    }
    steps.unshift(tag + ':nth-of-type(' + index + ')');
  }
  const path = steps.join(' > ');
  return path.length <= 240 && path ? path : null;
}

export function resolveElementPath(root, path) {
  if (!validElementPath(path)) return null;
  return root.querySelector(path.startsWith('#') ? path : ':scope > ' + path);
}

export function validElementPath(path) {
  if (typeof path !== 'string' || !path.length || path.length > 240) return false;
  return /^(?:#[A-Za-z_][\w-]{0,79}|[a-z][a-z0-9-]*:nth-of-type\([1-9][0-9]*\))(?: > [a-z][a-z0-9-]*:nth-of-type\([1-9][0-9]*\))*$/.test(path);
}

export function highlightAnchor(text, start, end) {
  const points = Array.from(text);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > points.length || end <= start || end - start > 500) return null;
  const quote = points.slice(start, end).join('');
  if (!quote.trim()) return null;
  return {
    start, end, quote,
    prefix: points.slice(Math.max(0, start - 64), start).join(''),
    suffix: points.slice(end, end + 64).join(''),
  };
}

export function reanchorHighlight(text, anchor) {
  const points = Array.from(text);
  const { quote, start, end, prefix, suffix } = anchor;
  if (!quote || !quote.trim()) return null;
  if (points.slice(start, end).join('') === quote) return { start, end };
  // Only exact quote occurrences qualify. Nearby matching context ranks repeats,
  // and a tie stays orphaned so an unrelated passage is never chosen arbitrarily.
  let best = null;
  let bestScore = -1;
  let tied = false;
  const quoteLength = Array.from(quote).length;
  const before = Array.from(prefix);
  const after = Array.from(suffix);
  let position = 0;
  let utf16 = 0;
  for (let match = text.indexOf(quote); match !== -1; match = text.indexOf(quote, match + 1)) {
    while (utf16 < match) utf16 += points[position++].length;
    let left = 0;
    let right = 0;
    while (left < before.length && points[position - 1 - left] === before[before.length - 1 - left]) left++;
    while (right < after.length && points[position + quoteLength + right] === after[right]) right++;
    const score = left + right;
    if (score > bestScore) {
      best = { start: position, end: position + quoteLength };
      bestScore = score;
      tied = false;
    } else if (score === bestScore) tied = true;
  }
  return tied ? null : best;
}

// Layout, node boundaries and block tags do not change this index. Preserve
// authored whitespace and decode entities through the HTML parser on each side.
export function indexMockupText(root, children, textValue) {
  const entries = [];
  const parts = [];
  let offset = 0;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    const value = textValue(node);
    if (value) {
      const end = offset + Array.from(value).length;
      entries.push({ node, start: offset, end });
      parts.push(value);
      offset = end;
    }
    const nested = children(node);
    for (let i = nested.length - 1; i >= 0; i--) stack.push(nested[i]);
  }
  return { text: parts.join(''), entries };
}

export function commentShortcut(event, mode, canWrite) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (event.key === 'Escape' && mode !== 'browse') return 'browse';
  if (event.repeat || !canWrite || event.key.toLowerCase() !== 'c') return null;
  const target = event.composedPath?.()[0] ?? event.target;
  if (target?.isContentEditable || target?.closest?.('input,textarea,select,[role="textbox"],[contenteditable]:not([contenteditable="false"])')) return null;
  return mode === 'pin' ? 'browse' : 'pin';
}

export function numberedComments(comments) {
  let number = 0;
  return comments.filter(comment => !comment.parent_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .map(comment => ({ ...comment, number: comment.anchor_kind === 'page' ? null : ++number }));
}

export function matchesComment(comment, { status, kind }) {
  return (status === 'resolved' ? Boolean(comment.resolved_at) : !comment.resolved_at)
    && (kind === 'all' || comment.anchor_kind === kind);
}

// A thread anchored to the other viewport is not drawn in the current one.
export function otherViewport(comment, viewport) {
  return comment.mockup_viewport && comment.mockup_viewport !== viewport ? comment.mockup_viewport : null;
}

export function viewportLabel(viewport) {
  return viewport === 'desktop' ? 'Desktop' : 'Mobile';
}

/** Exact occurrences of a bracket blank or saved quote, as Unicode code-point offsets. */
export function findQuoteRanges(text, quote, limit = 8) {
  if (typeof text !== 'string' || typeof quote !== 'string') return [];
  if (!quote.trim() || Array.from(quote).length > 500) return [];
  const ranges = [];
  let from = 0;
  while (ranges.length < limit) {
    const match = text.indexOf(quote, from);
    if (match < 0) break;
    const start = Array.from(text.slice(0, match)).length;
    const end = start + Array.from(quote).length;
    ranges.push({ start, end });
    from = match + quote.length;
  }
  return ranges;
}

const maxQuestionHighlights = 8;

/** A bracket token is a blank when it would be one on the page: caps, prices, or a real phrase. */
function isBracketBlank(raw) {
  const text = String(raw).replace(/\s+/g, ' ').trim();
  if (text.length < 2 || text.length > 160) return false;
  if (/[<>{}=\\`]/.test(text)) return false;
  if (/^\d+$/.test(text) || /^[.#]/.test(text) || /^[a-z][\w:-]*$/.test(text)) return false;
  if (/^confirm\s*:/i.test(text)) return /[A-Za-z]/.test(text.replace(/^confirm\s*:/i, ''));
  if (text.includes('$') && /[A-Za-z]/.test(text)) return true;
  if (/[A-Za-z]/.test(text) && text !== text.toLowerCase()) {
    const words = text.split(' ').filter(Boolean);
    const phrase = /[,;]/.test(text) ? words.length >= 2 && words.some(word => /[A-Za-z]/.test(word)) : words.length >= 4;
    if (phrase) return true;
  }
  if (text !== text.toUpperCase() || !/[A-Z]/.test(text)) return false;
  return /^[A-Z0-9][A-Z0-9 $,'’./:+&?-]*$/.test(text);
}

/** Bracketed blanks written into a hand-authored prompt. Links, indexes, and repeats are skipped. */
function blanksQuotedInPrompt(prompt) {
  if (typeof prompt !== 'string' || !prompt) return [];
  const seen = new Set();
  const blanks = [];
  for (const match of prompt.matchAll(/\[([^\[\]\r\n]{1,160})\]/g)) {
    const at = match.index ?? 0;
    if (prompt[at + match[0].length] === '(') continue;
    const inner = match[1].replace(/\s+/g, ' ').trim();
    if (!isBracketBlank(inner) || seen.has(inner)) continue;
    seen.add(inner);
    blanks.push(`[${inner}]`);
  }
  return blanks;
}

function rangesOverlap(left, right) {
  return left.start < right.end && right.start < left.end;
}

function promptBlankAnchors(prompt, text) {
  const ranges = [];
  for (const blank of blanksQuotedInPrompt(prompt)) {
    for (const range of findQuoteRanges(text, blank, maxQuestionHighlights)) {
      if (ranges.some(existing => rangesOverlap(existing, range))) continue;
      ranges.push(range);
      if (ranges.length >= maxQuestionHighlights) return ranges.map(highlightRange);
    }
  }
  return ranges.map(highlightRange);
}

function highlightRange(range) {
  return { kind: 'highlight', start: range.start, end: range.end };
}

function questionHasLocator(question) {
  if (!question) return false;
  if (question.anchorKind === 'pin' || question.anchorKind === 'highlight') return true;
  if (typeof question.blank === 'string' && question.blank.trim()) return true;
  return !question.anchorKind && !question.blank && blanksQuotedInPrompt(question.prompt).length > 0;
}

/**
 * Highlights and pins for one question on the page now on screen.
 * A saved pin or highlight wins, then a saved blank.
 * A hand-written question with neither highlights bracketed blanks quoted in its prompt.
 * A blank with no page highlights wherever that text appears.
 * A question saved on another page highlights only after that page opens.
 */
export function questionAnchors(question, pageId, text) {
  if (!question || question.visibility === 'dismissed') return [];
  const page = question.mockupPageId ?? null;
  if (page && page !== pageId) return [];
  if (question.anchorKind === 'pin' && page === pageId
    && Number.isFinite(Number(question.pinX)) && Number.isFinite(Number(question.pinY))) {
    return [{ kind: 'pin', xPct: Number(question.pinX), yPct: Number(question.pinY), viewport: question.pinViewport || null }];
  }
  if (question.anchorKind === 'highlight' && page === pageId && question.quote && text) {
    const range = reanchorHighlight(text, {
      start: question.rangeStart, end: question.rangeEnd, quote: question.quote,
      prefix: question.quotePrefix || '', suffix: question.quoteSuffix || '',
    });
    return range ? [{ kind: 'highlight', start: range.start, end: range.end }] : [];
  }
  if (!question.anchorKind && question.blank && text) {
    return findQuoteRanges(text, question.blank).map(highlightRange);
  }
  if (!question.anchorKind && !question.blank && question.prompt && text) {
    return promptBlankAnchors(question.prompt, text);
  }
  return [];
}

/** The saved answer is the first client message. Later replies stay in order after it. */
export function questionMessages(question) {
  const messages = [];
  if (question?.answer?.kind === 'answer' && question.answer.body) {
    messages.push({ id: 'answer', role: 'client', body: question.answer.body, at: question.answer.at ?? null });
  }
  for (const reply of question?.replies ?? []) {
    if (reply && typeof reply.body === 'string' && reply.body.trim()) messages.push(reply);
  }
  return messages;
}

/** Still needs someone to look at it. Hidden, addressed, answered, and not-needed questions do not count. */
export function questionNeedsAttention(question) {
  if (!question || question.visibility === 'dismissed' || question.addressed) return false;
  const kind = question.answer?.kind;
  return kind !== 'answer' && kind !== 'remove';
}

/**
 * Sidebar questions for the page now on screen.
 * Page-scoped questions stay on their page. Packet-wide questions stay when they
 * highlight here, have no blank or anchor, or match no page in the packet.
 */
export function questionVisibleOnPage(question, pageId, currentText, packetTexts) {
  if (!question) return false;
  const scoped = question.mockupPageId ?? null;
  if (scoped) return scoped === pageId;
  const texts = { ...(packetTexts && typeof packetTexts === 'object' ? packetTexts : {}) };
  if (pageId && typeof currentText === 'string') texts[pageId] = currentText;
  if (questionAnchors(question, pageId, currentText || '').length) return true;
  if (!questionHasLocator(question)) return true;
  const ids = Object.keys(texts);
  if (!ids.length) return true;
  return !ids.some(id => questionAnchors(question, id, texts[id] || '').length > 0);
}

/** Open page-scoped questions for each tab. Packet-wide questions stay off the badges. */
export function openPageQuestionCounts(pages, questions) {
  const counts = {};
  for (const page of pages || []) counts[page.id] = 0;
  for (const question of questions || []) {
    const pageId = question?.mockupPageId;
    if (!pageId || !(pageId in counts) || !questionNeedsAttention(question)) continue;
    counts[pageId] += 1;
  }
  return counts;
}

function defaultClipRead(node) {
  const view = node?.ownerDocument?.defaultView;
  const style = view?.getComputedStyle?.(node) ?? {};
  const rect = node?.getBoundingClientRect?.() ?? { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  return { style, rect };
}

function classText(node) {
  return typeof node?.className === 'string' ? node.className : node?.className?.baseVal || '';
}

function attr(node, name) {
  return node?.getAttribute?.(name) ?? null;
}

function rectsIntersect(a, b) {
  return a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function overflowClips(style) {
  return /(hidden|clip|scroll|auto)/.test(`${style?.overflow || ''} ${style?.overflowX || ''} ${style?.overflowY || ''}`);
}

function nearlyGone(rect) {
  return !rect || rect.width < 1 || rect.height < 1;
}

function insideSummary(node, details) {
  for (let current = node; current && current !== details; current = current.parentElement) {
    if (current.localName === 'summary') return true;
  }
  return false;
}

function headerTrigger(node) {
  if (!node) return null;
  if (node.localName === 'summary' || node.localName === 'button' || attr(node, 'aria-expanded') != null) return node;
  return node.querySelector?.('summary, button[aria-expanded], [aria-expanded], button, .faq-q, .faq-question') ?? node;
}

/** Walk up to the FAQ or accordion that owns this node, if there is one. */
export function enclosingFaq(node, root) {
  for (let current = node; current && current !== root; current = current.parentElement) {
    if (current.localName === 'details') {
      const header = [...(current.children || [])].find(child => child.localName === 'summary') || current;
      return {
        item: current, header, trigger: header, panel: current, kind: 'details',
        collapsed: current.open === false && !insideSummary(node, current),
      };
    }
    const cls = classText(current);
    if (/\b(faq-item|accordion-item)\b/.test(cls) || /(^|\s)faq(\s|$)/.test(cls)) {
      const header = current.querySelector?.('.faq-q, .faq-question, summary, button[aria-expanded], [aria-expanded], button')
        || current.previousElementSibling;
      const trigger = headerTrigger(header);
      const expanded = attr(trigger, 'aria-expanded');
      const collapsed = expanded === 'false' || (/\bcollapsed\b/.test(cls) && !/\b(open|active|expanded)\b/.test(cls));
      const panel = current.querySelector?.('.faq-a, .faq-answer, .accordion-panel, .accordion-body, [role="region"]') || current;
      return { item: current, header: header || current, trigger, panel, kind: 'faq', collapsed };
    }
  }
  return null;
}

/**
 * True when a highlight rectangle should not be painted: the text is hidden,
 * or an overflow-clipped ancestor no longer shows that box.
 */
export function highlightClipInfo(node, rect, root, read = defaultClipRead) {
  if (!node || !rect) return { clipped: true, faq: enclosingFaq(node, root) };
  let faq = enclosingFaq(node, root);
  for (let current = node; current && current !== root; current = current.parentElement) {
    const { style, rect: box } = read(current) || {};
    const parent = current.parentElement && current !== root ? read(current.parentElement) : null;
    const hidesSelf = style?.visibility === 'hidden' && parent?.style?.visibility !== 'hidden';
    const fadesSelf = style?.opacity !== undefined && style.opacity !== '' && Number(style.opacity) === 0
      && !(parent?.style?.opacity !== undefined && Number(parent.style.opacity) === 0);
    if (style?.display === 'none' || hidesSelf || fadesSelf) {
      return { clipped: true, faq: faq || enclosingFaq(current, root) };
    }
    if (current.localName === 'details' && current.open === false && !insideSummary(node, current)) {
      return { clipped: true, faq: enclosingFaq(current, root) };
    }
    const maxHeight = Number.parseFloat(style?.maxHeight);
    const height = Number.parseFloat(style?.height);
    if (overflowClips(style) && (nearlyGone(box) || maxHeight === 0 || height === 0 || !rectsIntersect(rect, box))) {
      if (!faq) {
        const prev = current.previousElementSibling;
        const header = headerTrigger(prev);
        if (header) faq = { item: current.parentElement, header, trigger: header, panel: current, kind: 'panel', collapsed: true };
      }
      return { clipped: true, faq };
    }
  }
  return { clipped: false, faq };
}

export function selectComment(comment, viewport) {
  return {
    id: comment.id,
    status: comment.resolved_at ? 'resolved' : 'open',
    viewport: comment.mockup_viewport ?? viewport,
  };
}
