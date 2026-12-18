import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PublicMockupReview, type PublicMockupView } from '../../components/approvals-v2/PublicMockupReview.tsx';
import { MockupPageSwitcher } from '../../components/approvals-v2/MockupPageSwitcher.tsx';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
import { loadVisitedPages, nextMockupPageId, rememberVisitedPage } from './mockup-pages';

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
});
