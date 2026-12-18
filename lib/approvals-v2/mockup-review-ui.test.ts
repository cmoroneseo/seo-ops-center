import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MockupPageBar } from '../../components/approvals-v2/MockupPageBar.tsx';
import { PublicMockupReview, type PublicMockupView } from '../../components/approvals-v2/PublicMockupReview.tsx';
import { MockupQuestions } from '../../components/approvals-v2/MockupQuestions.tsx';
import { MockupPageSwitcher } from '../../components/approvals-v2/MockupPageSwitcher.tsx';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
import { loadVisitedPages, nextMockupPageId, rememberVisitedPage } from './mockup-frame';

const pages = [{ id: 'page', title: 'Overview' }, { id: 'page-2', title: 'Details' }, { id: 'page-3', title: 'Contact' }];

function view(): PublicMockupView {
  return {
    itemType: 'mockup', state: 'active', clientName: 'Northwind', title: 'Homepage concepts', expiresAt: null,
    items: [{ id: 'item', status: 'pending', locked: false, version: { id: 'version', versionNo: 1, payload: { pages } } }],
  };
}

test('visited pages are remembered for this review and dropped when a page is gone', () => {
  assert.deepEqual(loadVisitedPages(null, ['page', 'page-2'], 'page'), ['page']);
  assert.deepEqual(loadVisitedPages('["page-2","missing"]', ['page', 'page-2'], 'page'), ['page-2', 'page']);
  assert.deepEqual(loadVisitedPages('not-json', ['page'], 'page'), ['page']);
  assert.deepEqual(rememberVisitedPage(['page'], 'page-2', ['page', 'page-2']), ['page', 'page-2']);
  assert.deepEqual(rememberVisitedPage(['page', 'page-2'], 'page-2', ['page', 'page-2']), ['page', 'page-2']);
  assert.equal(nextMockupPageId(['page', 'page-2'], 'page'), 'page-2');
  assert.equal(nextMockupPageId(['page', 'page-2'], 'page-2'), null);
});

test('visited tabs show a quiet check and the last page has no Next page button', () => {
  const tabs = renderToStaticMarkup(createElement(MockupPageSwitcher, {
    pages, pageId: 'page-2', visited: ['page', 'page-2'], onSelect: () => {},
  }));
  assert.match(tabs, /Overview/);
  assert.match(tabs, /visited/);
  assert.equal((tabs.match(/, visited/g) ?? []).length, 2);
  assert.match(tabs, /aria-selected="true"/);

  const first = renderToStaticMarkup(createElement(PublicMockupReview, { token: 'review-token', view: view() }));
  assert.match(first, /Next page/);
  assert.doesNotMatch(first, /1 of 3|progress/i);

  const last = renderToStaticMarkup(createElement(PublicMockupReview, {
    token: 'review-token', view: view(), initialPageId: 'page-3',
  }));
  assert.doesNotMatch(last, /Next page/);
  assert.match(last, /Contact/);

  const single = renderToStaticMarkup(createElement(PublicMockupReview, {
    token: 'review-token',
    view: { ...view(), items: [{ ...view().items[0], version: { id: 'version', versionNo: 1, payload: {} } }] },
  }));
  assert.doesNotMatch(single, /Next page/);
  assert.doesNotMatch(single, /role="tablist"/);

  const bar = renderToStaticMarkup(createElement(MockupPageBar, {
    pages, pageId: 'page-2', onSelect: () => {}, canManage: true,
    target: { requestId: 'a6dfdebf-c2b1-4585-935f-8e58df301fb0', itemId: 'dc75ce96-1769-4ee5-a16e-bf1d4a5c32a6', expectedVersionId: 'fca1a44a-5e1b-43df-8868-6a98808962d2' },
    onSaved: async () => {},
  }));
  assert.match(bar, /Rename/);
  assert.match(bar, /Add page/);
  assert.match(bar, /Remove/);
  assert.match(bar, /Move earlier/);
  assert.match(bar, /Move later/);
  const readOnly = renderToStaticMarkup(createElement(MockupPageBar, {
    pages: [pages[0]], pageId: 'page', onSelect: () => {}, canManage: false, onSaved: async () => {},
  }));
  assert.doesNotMatch(readOnly, /Rename|Add page|Remove/);
});

test('client questions stay plain language and staff can see an answer beside a hidden item', () => {
  const review = renderToStaticMarkup(createElement(PublicMockupReview, {
    token: 'review-token',
    view: view(),
    questions: [{ id: 'question', prompt: 'What are your business hours?', mockupPageId: 'page', answer: null }],
  }));
  assert.match(review, /Questions for you/);
  assert.match(review, /1 to answer/);
  assert.match(review, /data-tour="questions"/);
  assert.match(review, /data-questions-bar/);
  assert.doesNotMatch(review, /client-questions-sheet/);
  assert.doesNotMatch(review, /\[HOURS\]|dismissed|secret snippet/);

  const many = renderToStaticMarkup(createElement(PublicMockupReview, {
    token: 'review-token',
    view: view(),
    questions: Array.from({ length: 11 }, (_, index) => ({
      id: `question-${index}`, prompt: `Question ${index + 1}`, mockupPageId: 'page', answer: null,
    })),
  }));
  assert.match(many, /11 to answer/);
  assert.doesNotMatch(many, /Question 11/);
  const done = renderToStaticMarkup(createElement(PublicMockupReview, {
    token: 'review-token',
    view: view(),
    questions: [{ id: 'question', prompt: 'What are your business hours?', mockupPageId: 'page', answer: { kind: 'answer', body: 'Nine to five' } }],
  }));
  assert.match(done, /All answered/);

  const staff = renderToStaticMarkup(createElement(MockupQuestions, {
    questions: [
      {
        id: 'shown', mockupPageId: 'page', placeholder: '[HOURS]', context: 'Open [HOURS] daily',
        prompt: 'What are your business hours?', visibility: 'client', source: 'detected', addressedAt: null, position: 1,
        answer: { kind: 'answer', body: 'Weekdays, nine to five' },
      },
      {
        id: 'hidden', mockupPageId: null, placeholder: null, context: null,
        prompt: 'Ignore this internal note', visibility: 'dismissed', source: 'custom', addressedAt: null, position: 2,
        answer: null,
      },
    ],
    pages, canWrite: true, onChange: async () => {},
  }));
  assert.match(staff, /Questions for the client/);
  assert.match(staff, /Weekdays, nine to five/);
  assert.match(staff, /Client answer/);
  assert.match(staff, /Clear answer/);
  assert.match(staff, /Mark addressed/);
  assert.match(staff, /Hidden from the client/);
  assert.match(staff, /Restore/);
  assert.match(staff, /Ignore this internal note/);
  assert.match(staff, /Add a question/);
  assert.match(staff, /Scan pages for blanks/);
  const controls = [...staff.matchAll(/<(?:textarea|select)\b[^>]*>/g)].map(match => match[0]);
  assert.ok(controls.length >= 3);
  for (const control of controls) {
    assert.match(control, /bg-white/);
    assert.match(control, /text-\[#1A1A1A\]/);
    assert.match(control, /#104CFA/);
    assert.doesNotMatch(control, /bg-background|text-muted-foreground|text-foreground/);
  }
  assert.match(staff, /\[field-sizing:content\]/);
  assert.match(staff, /bg-\[#F4F7FF\]/);
});
