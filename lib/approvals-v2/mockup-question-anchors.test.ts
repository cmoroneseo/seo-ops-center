import assert from 'node:assert/strict';
import test from 'node:test';
import { enclosingFaq, findQuoteRanges, highlightClipInfo, openPageQuestionCounts, questionAnchors, questionMessages, questionNeedsAttention, questionVisibleOnPage } from './mockup-anchors.mjs';

const hours = {
  id: 'hours',
  prompt: 'What are your business hours?',
  mockupPageId: null,
  blank: '[HOURS]',
  anchorKind: null,
  addressed: false,
  visibility: 'client',
  answer: null,
  replies: [],
};

test('a packet-wide blank highlights every time it appears, and a page-scoped blank stays on its page', () => {
  const text = 'Open [HOURS] daily. Call [RESPONSE TIME]. Extra [HOURS] on Saturday.';
  assert.deepEqual(findQuoteRanges(text, '[HOURS]'), [
    { start: 5, end: 12 },
    { start: 48, end: 55 },
  ]);
  assert.deepEqual(findQuoteRanges(text, '[MISSING]'), []);
  assert.deepEqual(questionAnchors(hours, 'page', text), [
    { kind: 'highlight', start: 5, end: 12 },
    { kind: 'highlight', start: 48, end: 55 },
  ]);
  assert.deepEqual(questionAnchors({ ...hours, mockupPageId: 'page-2' }, 'page', text), []);
  assert.equal(questionAnchors({ ...hours, mockupPageId: 'page' }, 'page', 'No blank here.').length, 0);
  assert.deepEqual(questionAnchors({ ...hours, visibility: 'dismissed' }, 'page', text), []);
});

test('a saved pin or highlight is used instead of searching for a blank', () => {
  const text = 'Meet at [MAP] downtown.';
  const pin = {
    ...hours,
    mockupPageId: 'contact',
    blank: '[MAP]',
    anchorKind: 'pin',
    pinX: 40,
    pinY: 12.5,
    pinViewport: 'desktop',
  };
  assert.deepEqual(questionAnchors(pin, 'contact', text), [
    { kind: 'pin', xPct: 40, yPct: 12.5, viewport: 'desktop' },
  ]);
  assert.deepEqual(questionAnchors(pin, 'page', text), []);

  const highlight = {
    ...hours,
    mockupPageId: 'page',
    blank: null,
    anchorKind: 'highlight',
    quote: '[MAP]',
    rangeStart: 0,
    rangeEnd: 5,
    quotePrefix: 'Meet at ',
    quoteSuffix: ' downtown.',
  };
  assert.deepEqual(questionAnchors(highlight, 'page', text), [{ kind: 'highlight', start: 8, end: 13 }]);
});

function quoted(text: string, quote: string, occurrence = 0) {
  let from = 0;
  let match = -1;
  for (let i = 0; i <= occurrence; i++) {
    match = text.indexOf(quote, from);
    assert.ok(match >= 0, quote);
    from = match + quote.length;
  }
  const start = Array.from(text.slice(0, match)).length;
  return { kind: 'highlight' as const, start, end: start + Array.from(quote).length };
}

test('a custom question with no saved blank highlights bracketed blanks quoted in the prompt', () => {
  const text = 'The top bar and footer show [HOURS]. Plans are [$XX per employee per month] after setup.';
  const single = {
    ...hours,
    blank: null,
    anchorKind: null,
    prompt: 'What are your business hours? The top bar and footer show [HOURS].',
  };
  assert.deepEqual(questionAnchors(single, 'page', text), [quoted(text, '[HOURS]')]);
  const price = {
    ...hours,
    blank: null,
    anchorKind: null,
    mockupPageId: null,
    prompt: 'What pricing should we show for [$XX per employee per month]?',
  };
  assert.deepEqual(questionAnchors(price, 'anywhere', text), [quoted(text, '[$XX per employee per month]')]);
  assert.deepEqual(questionAnchors({ ...price, mockupPageId: 'payroll' }, 'payroll', text), [quoted(text, '[$XX per employee per month]')]);
  assert.deepEqual(questionAnchors({ ...price, mockupPageId: 'payroll' }, 'home', text), []);

  const page = [
    'The top bar and footer show [HOURS].',
    'Pricing is [$XX per employee per month] and [$X,XXX one time, or included].',
    'We cover [Payroll runs, filings, employee pay questions].',
    'Typical reply is [RESPONSE TIME]. Visit [MAP]. Founded in [YEAR].',
    'Read the guide and see item [1] and note [12].',
    'Open [See pricing] or [click here] when ready.',
  ].join(' ');
  const prompt = [
    'What are your business hours? The top bar and footer show [HOURS].',
    'What pricing should we show for [$XX per employee per month] and [$X,XXX one time, or included]?',
    'What should we put for [Payroll runs, filings, employee pay questions]?',
    'Also confirm [RESPONSE TIME], [MAP], and [YEAR].',
    'See [the guide](https://example.com/guide), item [1], note [12], [See pricing], and [click here].',
    'Repeat [HOURS] once more.',
  ].join(' ');
  const custom = { ...hours, blank: null, anchorKind: null, prompt, mockupPageId: null };
  const expected = [
    '[HOURS]',
    '[$XX per employee per month]',
    '[$X,XXX one time, or included]',
    '[Payroll runs, filings, employee pay questions]',
    '[RESPONSE TIME]',
    '[MAP]',
    '[YEAR]',
  ].map(quote => quoted(page, quote));
  assert.deepEqual(questionAnchors(custom, 'page', page), expected);
  assert.deepEqual(questionAnchors({ ...custom, mockupPageId: 'locations' }, 'locations', page), expected);
  assert.deepEqual(questionAnchors({ ...custom, mockupPageId: 'locations' }, 'payroll', page), []);
  assert.deepEqual(questionAnchors({ ...custom, visibility: 'dismissed' }, 'page', page), []);

  const many = Array.from({ length: 10 }, () => '[YEAR]').join(' ');
  assert.equal(questionAnchors({ ...hours, blank: null, prompt: 'Which [YEAR]?', mockupPageId: null }, 'page', many).length, 8);

  const linked = { ...hours, blank: null, anchorKind: null, prompt: 'See [HOURS](https://example.com/hours) and item [1].' };
  assert.deepEqual(questionAnchors(linked, 'page', 'Open [HOURS] daily and item [1].'), []);
});

test('a saved anchor or blank still wins over blanks quoted in the prompt', () => {
  const text = 'Open [HOURS] daily. Plans are [$XX per employee per month].';
  const prompt = 'What are your business hours? Show [HOURS] and [$XX per employee per month].';
  assert.deepEqual(questionAnchors({ ...hours, blank: '[HOURS]', prompt }, 'page', text), [quoted(text, '[HOURS]')]);
  assert.deepEqual(questionAnchors({ ...hours, blank: '[MISSING]', prompt }, 'page', text), []);
  assert.deepEqual(questionAnchors({
    ...hours,
    blank: null,
    prompt,
    mockupPageId: 'page',
    anchorKind: 'pin',
    pinX: 8,
    pinY: 9,
    pinViewport: 'desktop',
  }, 'page', text), [{ kind: 'pin', xPct: 8, yPct: 9, viewport: 'desktop' }]);
  assert.deepEqual(questionAnchors({
    ...hours,
    blank: null,
    prompt,
    mockupPageId: 'page',
    anchorKind: 'highlight',
    quote: '[$XX per employee per month]',
    rangeStart: 0,
    rangeEnd: 1,
    quotePrefix: 'Plans are ',
    quoteSuffix: '.',
  }, 'page', text), [quoted(text, '[$XX per employee per month]')]);
  assert.deepEqual(questionAnchors({
    ...hours,
    blank: null,
    prompt,
    mockupPageId: 'page',
    anchorKind: 'highlight',
    quote: '[NOT ON PAGE]',
    rangeStart: 0,
    rangeEnd: 13,
    quotePrefix: '',
    quoteSuffix: '',
  }, 'page', text), []);
});

test('an existing answer is the first message and later replies follow it', () => {
  const thread = questionMessages({
    answer: { kind: 'answer', body: 'Nine to five', at: '2026-12-01T00:00:00Z' },
    replies: [
      { id: 'r1', role: 'staff', body: 'Does that include Saturday?', at: '2026-12-02T00:00:00Z' },
      { id: 'r2', role: 'client', body: 'No', at: '2026-12-03T00:00:00Z' },
    ],
  });
  assert.deepEqual(thread.map(message => message.body), [
    'Nine to five',
    'Does that include Saturday?',
    'No',
  ]);
  assert.equal(thread[0].role, 'client');
  assert.deepEqual(questionMessages({ answer: { kind: 'remove', body: null }, replies: [] }), []);
  assert.equal(questionNeedsAttention(hours), true);
  assert.equal(questionNeedsAttention({ ...hours, addressed: true }), false);
  assert.equal(questionNeedsAttention({ ...hours, visibility: 'dismissed' }), false);
  assert.equal(questionNeedsAttention({ ...hours, answer: { kind: 'remove', body: null } }), false);
  assert.equal(questionNeedsAttention({ ...hours, answer: { kind: 'answer', body: 'Nine to five' } }), false);
  assert.equal(questionNeedsAttention({ ...hours, answer: null }), true);
});

test('the sidebar keeps this page’s questions and only the packet-wide ones that belong here', () => {
  const pages = {
    page: 'Open [HOURS] daily. Typical reply is [RESPONSE TIME].',
    payroll: 'Payroll starts at [$XX per employee per month].',
    locations: 'Find us at [MAP].',
  };
  const hoursQ = { ...hours, mockupPageId: null, blank: '[HOURS]', prompt: 'What are your hours? [HOURS]' };
  const reply = { ...hours, id: 'reply', mockupPageId: null, blank: '[RESPONSE TIME]', prompt: 'How fast? [RESPONSE TIME]' };
  const map = { ...hours, id: 'map', mockupPageId: null, blank: '[MAP]', prompt: 'Where is the map? [MAP]' };
  const missing = { ...hours, id: 'missing', mockupPageId: null, blank: '[PARKING]', prompt: 'Where is parking? [PARKING]' };
  const general = { ...hours, id: 'general', mockupPageId: null, blank: null, prompt: 'Anything else we should know?' };
  const payrollOnly = { ...hours, id: 'payroll', mockupPageId: 'payroll', blank: '[$XX per employee per month]', prompt: 'What price?' };

  assert.equal(questionVisibleOnPage(hoursQ, 'page', pages.page, pages), true);
  assert.equal(questionVisibleOnPage(reply, 'page', pages.page, pages), true);
  assert.equal(questionVisibleOnPage(map, 'page', pages.page, pages), false);
  assert.equal(questionVisibleOnPage(map, 'locations', pages.locations, pages), true);
  assert.equal(questionVisibleOnPage(missing, 'page', pages.page, pages), true);
  assert.equal(questionVisibleOnPage(general, 'payroll', pages.payroll, pages), true);
  assert.equal(questionVisibleOnPage(payrollOnly, 'page', pages.page, pages), false);
  assert.equal(questionVisibleOnPage(payrollOnly, 'payroll', pages.payroll, pages), true);

  assert.deepEqual(openPageQuestionCounts(
    [{ id: 'page' }, { id: 'payroll' }, { id: 'locations' }],
    [hoursQ, reply, map, missing, general, payrollOnly, { ...payrollOnly, id: 'done', addressed: true }],
  ), { page: 0, payroll: 1, locations: 0 });
});

function faqNode(partial: Record<string, unknown>) {
  return {
    localName: 'div',
    parentElement: null,
    children: [] as unknown[],
    className: '',
    open: undefined as boolean | undefined,
    previousElementSibling: null as unknown,
    getAttribute: (name: string) => (partial.attrs as Record<string, string> | undefined)?.[name] ?? null,
    querySelector: () => null,
    ...partial,
  };
}

test('collapsed FAQ answers clip highlight boxes and keep the header as the badge target', () => {
  const body = faqNode({ localName: 'body' });
  const details = faqNode({ localName: 'details', open: false, parentElement: body });
  const summary = faqNode({ localName: 'summary', parentElement: details });
  const answer = faqNode({ localName: 'p', parentElement: details });
  details.children = [summary, answer];
  const read = (node: { localName?: string; open?: boolean }) => ({
    style: { display: 'block', visibility: 'visible', opacity: '1', overflow: 'visible', maxHeight: 'none', height: 'auto' },
    rect: node.localName === 'details' && node.open === false
      ? { left: 0, top: 40, right: 400, bottom: 72, width: 400, height: 32 }
      : { left: 0, top: 40, right: 400, bottom: 120, width: 400, height: 80 },
  });
  const leaked = { left: 24, top: 88, right: 180, bottom: 110, width: 156, height: 22 };
  assert.equal(highlightClipInfo(answer as never, leaked, body as never, read as never).clipped, true);
  assert.equal(enclosingFaq(answer as never, body as never)?.header, summary);
  assert.equal(enclosingFaq(answer as never, body as never)?.collapsed, true);

  details.open = true;
  assert.equal(highlightClipInfo(answer as never, leaked, body as never, read as never).clipped, false);
  assert.equal(enclosingFaq(answer as never, body as never)?.collapsed, false);

  const item = faqNode({ localName: 'div', className: 'faq-item', parentElement: body });
  const trigger = faqNode({
    localName: 'button', parentElement: item, attrs: { 'aria-expanded': 'false' },
  });
  const panel = faqNode({ localName: 'div', className: 'faq-a', parentElement: item });
  const quote = faqNode({ localName: 'span', parentElement: panel });
  item.querySelector = (selector: string) => String(selector).includes('faq-a') ? panel : trigger;
  const collapsedRead = (node: { className?: string }) => ({
    style: {
      display: 'block', visibility: 'visible', opacity: '1',
      overflow: node.className === 'faq-a' ? 'hidden' : 'visible',
      maxHeight: node.className === 'faq-a' ? '0px' : 'none',
      height: node.className === 'faq-a' ? '0px' : 'auto',
    },
    rect: node.className === 'faq-a'
      ? { left: 0, top: 80, right: 400, bottom: 80, width: 400, height: 0 }
      : { left: 0, top: 40, right: 400, bottom: 80, width: 400, height: 40 },
  });
  const clip = highlightClipInfo(quote as never, leaked, body as never, collapsedRead as never);
  assert.equal(clip.clipped, true);
  assert.equal(clip.faq?.header, trigger);
  assert.equal(clip.faq?.collapsed, true);

  const hidden = faqNode({ localName: 'p', parentElement: body });
  assert.equal(highlightClipInfo(hidden as never, leaked, body as never, (() => ({
    style: { display: 'none', visibility: 'visible', opacity: '1', overflow: 'visible' },
    rect: leaked,
  })) as never).clipped, true);
});
