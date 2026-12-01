import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { AgencyComments, type AgencyComment } from '../../components/approvals-v2/AgencyComments';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const comment = (id: string, extra: Partial<AgencyComment> = {}): AgencyComment => ({
  id, item_id: 'item', block_id: null, pin_target: null, parent_id: null, anchor_kind: 'page', author_kind: 'client', author_name: 'Client',
  body: 'Body ' + id, quote: null, suggested_text: null, suggested_image_key: null, suggestion_status: null, suggestion_reply: null,
  resolved_at: null, resolved_in_version_id: null, previewUrl: null, mine: false, deleted: false, ...extra,
});

test('internal review shows Delete only on my comments, confirms first, and renders deleted threads as placeholders', async t => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
  globalThis.window = dom.window as unknown as Window & typeof globalThis;
  globalThis.document = dom.window.document;
  const requests: { url: string; body: { action: string } }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true });
  });
  const refresh = t.mock.fn();
  const comments = [
    comment('client-root'),
    comment('my-reply', { parent_id: 'client-root', author_kind: 'staff', author_name: 'Me', mine: true }),
    comment('their-reply', { parent_id: 'client-root', author_kind: 'staff', author_name: 'Other' }),
    comment('gone', { author_kind: 'staff', author_name: 'Me', body: '', deleted: true }),
    comment('reply-under-gone', { parent_id: 'gone', author_kind: 'staff', author_name: 'Other' }),
  ];
  const root = createRoot(document.body);
  try {
    await act(async () => {
      root.render(createElement(AgencyComments, { requestId: 'req', comments, currentImages: {}, canWrite: true, refresh, staff: true }));
    });
    const text = () => document.body.textContent ?? '';
    const buttons = () => [...document.querySelectorAll('button')];
    const byText = (label: RegExp) => buttons().filter(button => label.test(button.textContent ?? ''));
    assert.match(text(), /Comments \(1\)/, 'the count leaves out deleted threads');
    assert.match(text(), /Comment deleted/);
    assert.match(text(), /reply-under-gone|Body reply-under-gone/);
    // One Delete for my reply; none for the client comment, the other reply, or the placeholder.
    assert.equal(byText(/^Delete your reply$/).length, 1);
    assert.equal(byText(/^Delete/).length, 1);
    const articles = [...document.querySelectorAll('article')];
    assert.equal(articles[1].querySelector('textarea'), null, 'no reply box on a deleted thread');
    assert.equal(articles[1].querySelectorAll('button').length, 0, 'no actions on a deleted thread');

    await act(async () => { byText(/^Delete your reply$/)[0].click(); });
    assert.match(text(), /Delete this reply\? It will be hidden for everyone\./);
    await act(async () => { byText(/^Cancel$/)[0].click(); });
    assert.equal(requests.length, 0);
    await act(async () => { byText(/^Delete your reply$/)[0].click(); });
    await act(async () => { byText(/^Delete reply$/)[0].click(); });
    assert.deepEqual(requests, [{ url: '/api/approval-requests/req/comments/my-reply', body: { action: 'delete' } }]);
    assert.equal(refresh.mock.callCount(), 1);
    assert.match(text(), /Reply deleted\./);
  } finally {
    await act(async () => { root.unmount(); });
    dom.window.close();
  }
});
