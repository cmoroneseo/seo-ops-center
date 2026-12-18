import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { renderMockupViewer } from './mockup-viewer';

const html = `<!doctype html><html><body>
  <p>Open [HOURS] on weekdays. The plan is [$XX per employee per month]. Setup is [$X,XXX one time, or included].</p>
</body></html>`;
const questionId = 'a6dfdebf-c2b1-4585-935f-8e58df301fb0';
const priceId = 'b6dfdebf-c2b1-4585-935f-8e58df301fb0';

function question(id: string, prompt: string, blank: string | null, page: string | null) {
  return {
    id, prompt, mockupPageId: page, blank, anchorKind: null, addressed: false, visibility: 'client',
    answer: null, replies: [] as { id: string; role: string; body: string; at: string }[],
  };
}

test('team questions highlight in cobalt and live in the same sidebar as feedback', async () => {
  const staffShell = renderMockupViewer({
    html, nonce: 'test',
    review: { versionId: 'version', canWrite: true, pageId: 'page', questionsUrl: '/api/approval-requests/request/questions' },
  });
  assert.match(staffShell, /id="kind-question"/);
  assert.match(staffShell, /Question/);
  assert.match(staffShell, /id="lane-questions"/);
  const css = readFileSync(new URL('./mockup-viewer.css', import.meta.url), 'utf8');
  assert.match(css, /#104CFA/);
  assert.match(css, /#2057EC/);
  assert.match(css, /\.marker\.question/);
  assert.match(css, /\.highlight-fragment\.question/);
  assert.match(css, /background: #3a3a3a/);

  const questions = [
    question(questionId, 'What are your business hours? The top bar shows [HOURS].', null, 'page'),
    question(priceId, 'What price should we show for [$XX per employee per month] and [$X,XXX one time, or included]?', null, null),
    question('d6dfdebf-c2b1-4585-935f-8e58df301fb0', 'Where should the map go?', '[MAP]', 'page-2'),
    question('e6dfdebf-c2b1-4585-935f-8e58df301fb0', 'Where should the map go? [MAP]', '[MAP]', null),
  ];
  const writes: { url: string; body: Record<string, unknown> }[] = [];
  let stored = questions.map(item => ({ ...item, replies: [...item.replies] }));
  const dom = new JSDOM(renderMockupViewer({
    html, nonce: 'test',
    review: {
      requestId: 'request', versionId: 'version', canWrite: true, client: true, pageId: 'page',
      endpoint: '/api/public/approvals/token/mockup/comments',
      questionsUrl: '/api/public/approvals/token/questions',
      pages: [{ id: 'page', title: 'Overview' }, { id: 'page-2', title: 'Details' }],
      pageTexts: {
        page: 'Open [HOURS] on weekdays. The plan is [$XX per employee per month]. Setup is [$X,XXX one time, or included].',
        'page-2': 'Find the office at [MAP].',
      },
    },
  }), {
    runScripts: 'dangerously',
    url: 'https://review.test/r/token',
    beforeParse(window) {
      window.ResizeObserver = class { observe() {} disconnect() {} } as unknown as typeof ResizeObserver;
      Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 800 });
      Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 600 });
      window.HTMLElement.prototype.scrollIntoView = () => {};
      window.Element.prototype.getBoundingClientRect = () => ({
        left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700, x: 0, y: 0, toJSON() { return {}; },
      });
      window.Range.prototype.getClientRects = () => [{
        left: 30, top: 40, right: 140, bottom: 62, width: 110, height: 22, x: 30, y: 40, toJSON() { return {}; },
      }] as unknown as DOMRectList;
      window.fetch = (async (target: string, init?: RequestInit) => {
        const url = String(target);
        if (init?.body) {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          writes.push({ url, body });
          stored = stored.map(item => {
            if (item.id !== body.questionId) return item;
            if (body.kind === 'remove') return { ...item, answer: { kind: 'remove', body: null } };
            if (body.kind === 'clear') return { ...item, answer: null };
            if (body.kind === 'answer') return { ...item, answer: { kind: 'answer', body: body.body } };
            if (body.kind === 'reply') {
              return { ...item, replies: [...item.replies, { id: 'c6dfdebf-c2b1-4585-935f-8e58df301fb0', role: 'client', body: String(body.body), at: '2026-12-18T00:00:00Z' }] };
            }
            return item;
          });
          return Response.json({ ok: true, questionId: body.questionId, kind: body.kind });
        }
        if (url.includes('/questions')) return Response.json({ questions: stored });
        return Response.json({
          comments: [{
            id: 'pin-1', anchor_kind: 'pin', mockup_viewport: 'desktop', mockup_x_pct: 20, mockup_y_pct: 30,
            body: 'Move this headline', author_name: 'Client', created_at: '2026-12-01T00:00:00Z',
            parent_id: null, resolved_at: null, mine: true, deleted: false,
          }],
        });
      }) as typeof fetch;
    },
  });
  const errors: string[] = [];
  dom.window.addEventListener('error', event => errors.push(event.message));
  try {
    const document = dom.window.document;
    const settle = () => new Promise(resolve => setImmediate(resolve));
    await settle();
    await settle();
    assert.equal(document.querySelector('h2')?.textContent?.includes('Review'), true);
    assert.equal(document.querySelector('#kind-question'), null, 'clients do not place questions');
    const highlights = [...document.querySelectorAll<HTMLElement>('.highlight-fragment.question')];
    assert.ok(highlights.length >= 3, 'quoted blanks are highlighted');
    const priceMarks = highlights.filter(node => node.dataset.question === priceId);
    assert.ok(priceMarks.length >= 2, 'one custom question highlights each blank it quotes');
    assert.equal(document.getElementById('comment-count')?.textContent, '3', 'Review counts this page’s questions and feedback');
    assert.equal(document.getElementById('question-open-count')?.textContent, '2');
    assert.equal(document.querySelector('[data-question="d6dfdebf-c2b1-4585-935f-8e58df301fb0"]'), null, 'another page’s question stays off this sidebar');
    assert.equal(document.querySelector('[data-question="e6dfdebf-c2b1-4585-935f-8e58df301fb0"]'), null, 'a packet-wide blank stays on the page that contains it');
    assert.equal(document.querySelector('.marker.question')?.textContent, '?');
    const feedback = document.querySelector<HTMLElement>('.marker:not(.question)');
    assert.ok(feedback, 'client feedback keeps its own pin');
    assert.equal(feedback?.classList.contains('question'), false);

    priceMarks[0].click();
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /What price should we show/);
    assert.equal(document.querySelector<HTMLElement>(`.highlight-fragment.question[data-question="${priceId}"]`)?.getAttribute('aria-pressed'), 'true');

    highlights[0].click();
    const detail = document.getElementById('thread-detail')!;
    assert.match(detail.textContent ?? '', /Question/);
    assert.match(detail.textContent ?? '', /What are your business hours\?|What price should we show\?/);
    const reply = detail.querySelector('textarea');
    assert.ok(reply);
    assert.equal(document.activeElement, reply);

    document.querySelector<HTMLButtonElement>(`[data-question="${priceId}"]`)!.click();
    assert.equal(document.querySelector(`[data-question="${priceId}"]`)?.getAttribute('aria-pressed'), 'true');
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /All pages/);

    document.getElementById('lane-questions')!.click();
    assert.equal(document.querySelector('[data-thread="pin-1"]'), null);
    assert.ok(document.querySelector(`[data-question="${questionId}"]`));
    document.getElementById('lane-feedback')!.click();
    assert.equal(document.querySelector(`[data-question="${questionId}"]`), null);
    assert.ok(document.querySelector('[data-thread="pin-1"]'));
    assert.equal(document.getElementById('comment-count')?.textContent, '3');
    assert.equal(document.getElementById('question-open-count')?.textContent, '2');
    document.getElementById('lane-all')!.click();

    const hours = document.querySelector<HTMLButtonElement>(`[data-question="${questionId}"]`)!;
    hours.click();
    const box = document.getElementById('thread-detail')!.querySelector('textarea')!;
    box.value = 'Nine to five';
    box.form?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.body.kind, 'answer');
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /Nine to five/);

    const follow = document.getElementById('thread-detail')!.querySelector('textarea')!;
    follow.value = 'Does Saturday count?';
    follow.form?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.body.kind, 'reply');
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /Does Saturday count\?/);

    const notNeeded = [...document.getElementById('thread-detail')!.querySelectorAll('button')].find(button => button.textContent === 'Not needed');
    notNeeded!.click();
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.body.kind, 'remove');
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /We’ll leave this out/);
    const undo = [...document.getElementById('thread-detail')!.querySelectorAll('button')].find(button => button.textContent === 'Undo');
    undo!.click();
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.body.kind, 'clear');
    assert.doesNotMatch(document.getElementById('thread-detail')?.textContent ?? '', /We’ll leave this out/);
    document.querySelector<HTMLButtonElement>(`[data-question="${questionId}"]`)!.click();
    assert.equal(document.getElementById('thread-list')?.hidden, true);
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /Back to list/);
    assert.ok(document.getElementById('thread-detail')?.querySelector('textarea'));
    [...document.getElementById('thread-detail')!.querySelectorAll('button')].find(button => button.textContent === 'Back to list')!.click();
    assert.equal(document.getElementById('thread-list')?.hidden, false);
    assert.equal(document.querySelector('.highlight-fragment.question[data-question="d6dfdebf-c2b1-4585-935f-8e58df301fb0"]'), null);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});
