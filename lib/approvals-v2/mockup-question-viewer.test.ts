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
    assert.equal([...detail.querySelectorAll('button')].some(button => button.textContent === 'Edit'), false, 'clients cannot edit a posted question');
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
    assert.equal(document.getElementById('question-open-count')?.textContent, '1');
    assert.equal(document.querySelector(`.highlight-fragment.question[data-question="${questionId}"]`), null);
    const undo = [...document.getElementById('thread-detail')!.querySelectorAll('button')].find(button => button.textContent === 'Undo');
    undo!.click();
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.body.kind, 'clear');
    assert.doesNotMatch(document.getElementById('thread-detail')?.textContent ?? '', /We’ll leave this out/);
    assert.equal(document.getElementById('question-open-count')?.textContent, '2');
    assert.ok(document.querySelector(`.highlight-fragment.question[data-question="${questionId}"]`), 'Undo restores the cobalt highlight');
    document.querySelector<HTMLButtonElement>(`[data-question="${questionId}"]`)!.click();
    assert.equal(document.getElementById('thread-list')?.hidden, true);
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /Back to list/);
    assert.ok(document.getElementById('thread-detail')?.querySelector('textarea'));
    document.querySelector<HTMLButtonElement>('#thread-detail .heading button')!.click();
    assert.equal(document.getElementById('thread-list')?.hidden, false);
    assert.equal(document.querySelector('.highlight-fragment.question[data-question="d6dfdebf-c2b1-4585-935f-8e58df301fb0"]'), null);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test('staff can reword a posted question and undo Not needed without losing the thread', async () => {
  const questions = [
    question(questionId, 'What are your business hours? The top bar shows [HOURS].', null, 'page'),
    question(priceId, 'What price should we show for [$XX per employee per month]?', null, 'page'),
  ];
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  let stored = questions.map(item => ({ ...item, replies: [...item.replies], source: 'custom', visibility: 'client' }));
  const posted: unknown[] = [];
  const dom = new JSDOM(renderMockupViewer({
    html, nonce: 'test',
    review: {
      requestId: 'request', versionId: 'version', canWrite: true, pageId: 'page',
      questionsUrl: '/api/approval-requests/request/questions',
      pages: [{ id: 'page', title: 'Overview' }],
    },
  }), {
    runScripts: 'dangerously',
    url: 'https://agency.test/approvals/request',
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
      Object.defineProperty(window, 'parent', { value: { postMessage(data: unknown) { posted.push(data); } } });
      window.fetch = (async (_target: string, init?: RequestInit) => {
        if (init?.body) {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          writes.push({ method: String(init.method ?? 'GET'), body });
          stored = stored.map(item => {
            if (item.id !== body.questionId) return item;
            if (init.method === 'PATCH' || body.action === 'edit') return { ...item, prompt: String(body.prompt) };
            if (body.action === 'remove') return { ...item, answer: { kind: 'remove', body: null }, addressed: false };
            if (body.action === 'clear') return { ...item, answer: null, addressed: false };
            return item;
          });
          return Response.json({ ok: true, questionId: body.questionId, prompt: body.prompt });
        }
        return Response.json({ questions: stored, comments: [] });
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
    document.querySelector<HTMLButtonElement>(`[data-question="${questionId}"]`)!.click();
    const detail = document.getElementById('thread-detail')!;
    const edit = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Edit');
    assert.ok(edit, 'staff see Edit on a posted question');
    assert.ok([...detail.querySelectorAll('button')].some(button => button.textContent === 'Not needed'));
    edit!.click();
    const wording = detail.querySelector<HTMLTextAreaElement>('textarea[aria-label="Question wording"]')!;
    assert.equal(wording.value, 'What are your business hours? The top bar shows [HOURS].');
    const save = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Save')!;
    assert.equal(save.disabled, true);
    wording.value = 'When is the office open? The top bar shows [HOURS].';
    wording.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    assert.equal(save.disabled, false);
    wording.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.method, 'PATCH');
    assert.equal(writes.at(-1)?.body.prompt, 'When is the office open? The top bar shows [HOURS].');
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /When is the office open/);
    assert.match(document.querySelector(`#thread-list [data-question="${questionId}"]`)?.textContent ?? '', /When is the office open/);

    const notNeeded = [...document.getElementById('thread-detail')!.querySelectorAll('button')].find(button => button.textContent === 'Not needed');
    notNeeded!.click();
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.body.action, 'remove');
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /We’ll leave this out/);
    assert.ok([...document.getElementById('thread-detail')!.querySelectorAll('button')].some(button => button.textContent === 'Undo'));
    assert.equal(document.querySelector(`.highlight-fragment.question[data-question="${questionId}"]`), null);
    assert.equal(document.getElementById('question-open-count')?.textContent, '1');
    const undo = [...document.getElementById('thread-detail')!.querySelectorAll('button')].find(button => button.textContent === 'Undo');
    undo!.click();
    await settle();
    await settle();
    assert.equal(writes.at(-1)?.body.action, 'clear');
    assert.doesNotMatch(document.getElementById('thread-detail')?.textContent ?? '', /We’ll leave this out/);
    assert.equal(document.getElementById('question-open-count')?.textContent, '2');
    assert.ok(document.querySelector(`.highlight-fragment.question[data-question="${questionId}"]`));
    assert.ok(posted.some(message => message && typeof message === 'object' && (message as { type?: string }).type === 'question-state'));
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test('a later collapsed FAQ occurrence still gets a header badge when the first blank is visible', async () => {
  const faqHtml = `<!doctype html><html><body>
    <table><tr><td>Plan</td><td>[$X,XXX to $X,XXX]</td></tr></table>
    <details id="cost">
      <summary>What does the setup include?</summary>
      <p>Setup is [$X,XXX to $X,XXX], billed once. The same range is [$X,XXX to $X,XXX] after tax.</p>
    </details>
    <details id="start">
      <summary>When does work start?</summary>
      <p>Kickoff is the following Monday.</p>
    </details>
  </body></html>`;
  const rangeId = 'f6dfdebf-c2b1-4585-935f-8e58df301fb0';
  const questions = [
    question(rangeId, 'What price should we show for [$X,XXX to $X,XXX]?', null, 'page'),
  ];
  const aim: { node: Element | null } = { node: null };
  let copy: ShadowRoot | undefined;
  const stored = questions.map(item => ({ ...item, replies: [...item.replies] }));
  const dom = new JSDOM(renderMockupViewer({
    html: faqHtml, nonce: 'test',
    review: {
      requestId: 'request', versionId: 'version', canWrite: true, client: true, pageId: 'page',
      endpoint: '/api/public/approvals/token/mockup/comments',
      questionsUrl: '/api/public/approvals/token/questions',
      pages: [{ id: 'page', title: 'Overview' }],
    },
  }), {
    runScripts: 'dangerously',
    url: 'https://review.test/r/token',
    beforeParse(window) {
      const attach = window.HTMLElement.prototype.attachShadow;
      window.HTMLElement.prototype.attachShadow = function (options: ShadowRootInit) {
        const root = attach.call(this, options);
        copy = root;
        root.elementsFromPoint = () => aim.node ? [aim.node] : [];
        return root;
      };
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
      window.fetch = (async (target: string) => {
        const url = String(target);
        if (url.includes('/questions')) return Response.json({ questions: stored });
        return Response.json({ comments: [] });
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
    const details = (id: string) => copy!.querySelector<HTMLDetailsElement>('#' + id)!;
    const clickSummary = (id: string) => {
      aim.node = details(id).querySelector('summary');
      document.getElementById('scaled')!.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true, cancelable: true, clientX: 48, clientY: 96,
      }));
    };
    const faqBadges = () => [...document.querySelectorAll<HTMLElement>('.marker.question.faq-question')];
    const highlights = () => [...document.querySelectorAll<HTMLElement>(`.highlight-fragment.question[data-question="${rangeId}"]`)];

    assert.equal(details('cost').open, false);
    assert.equal(highlights().length, 1, 'only the visible pricing-table blank is highlighted while the FAQ is collapsed');
    assert.equal(faqBadges().length, 1, 'the collapsed FAQ header still gets one ? badge for later occurrences');
    assert.equal(faqBadges()[0].dataset.question, rangeId);
    assert.equal(faqBadges()[0].textContent, '?');

    faqBadges()[0].click();
    await settle();
    assert.equal(details('cost').open, true, 'the FAQ badge expands the collapsed answer');
    assert.equal(highlights().length, 3, 'expanding paints the blanks inside the FAQ answer');
    assert.equal(faqBadges().length, 0, 'the header badge leaves once the FAQ answer is visible');
    assert.match(document.getElementById('thread-detail')?.textContent ?? '', /What price should we show/);
    assert.equal(document.getElementById('thread-list')?.hidden, true);

    clickSummary('cost');
    await settle();
    assert.equal(details('cost').open, false);
    assert.equal(highlights().length, 1, 're-collapsing hides the inner FAQ highlights');
    assert.equal(faqBadges().length, 1, 're-collapsing restores the ? badge on the FAQ header');
    assert.equal(faqBadges()[0].dataset.question, rangeId);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});
