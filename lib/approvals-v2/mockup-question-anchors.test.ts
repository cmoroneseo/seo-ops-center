import assert from 'node:assert/strict';
import test from 'node:test';
import { findQuoteRanges, questionAnchors, questionMessages, questionNeedsAttention } from './mockup-anchors.mjs';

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
});
