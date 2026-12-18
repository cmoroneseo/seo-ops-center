import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { PublicMockupReview, type PublicMockupView } from '../../components/approvals-v2/PublicMockupReview.tsx';
import { MockupQuestions } from '../../components/approvals-v2/MockupQuestions.tsx';
import { MockupReviewTour } from '../../components/approvals-v2/MockupReviewTour.tsx';
import {
  buildMockupReviewTourSteps,
  browserLocalStorage,
  cardFitsViewport,
  mockupReviewTourStorageKey,
  moveTourStep,
  openTourAfterPress,
  placeTourCard,
  previewToolbarFallback,
  readAnnotationToolsRect,
  readTourSeen,
  resolveTourTargetRect,
  shiftRect,
  shouldAutoStartMockupTour,
  tourCardWidth,
  writeTourSeen,
  type Rect,
} from '../../components/approvals-v2/mockup-review-tour.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pages = [{ id: 'page', title: 'Overview' }, { id: 'page-2', title: 'Details' }];

function view(status: 'pending' | 'approved' | 'changes_requested' = 'pending', state: PublicMockupView['state'] = 'active'): PublicMockupView {
  return {
    itemType: 'mockup', state, clientName: 'Northwind', title: 'Homepage concepts', expiresAt: null,
    items: [{ id: 'item', status, locked: false, version: { id: 'version', versionNo: 1, payload: { pages } } }],
  };
}

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key: string) { return values.has(key) ? values.get(key)! : null; },
    key(index: number) { return [...values.keys()][index] ?? null; },
    removeItem(key: string) { values.delete(key); },
    setItem(key: string, value: string) { values.set(key, value); },
  };
}

function setRect(element: Element, rect: Rect) {
  element.getBoundingClientRect = () => ({
    x: rect.left, y: rect.top, top: rect.top, left: rect.left,
    width: rect.width, height: rect.height,
    bottom: rect.top + rect.height, right: rect.left + rect.width,
    toJSON() { return rect; },
  }) as DOMRect;
}

test('tour steps follow the controls that are actually on the page', () => {
  assert.deepEqual(buildMockupReviewTourSteps({ pageCount: 3, questionCount: 2 }).map(step => step.id), [
    'pages', 'annotate', 'questions', 'decision',
  ]);
  assert.deepEqual(buildMockupReviewTourSteps({ pageCount: 1, questionCount: 0 }).map(step => step.id), [
    'annotate', 'decision',
  ]);
  assert.deepEqual(buildMockupReviewTourSteps({ pageCount: 2, questionCount: 0 }).map(step => step.id), [
    'pages', 'annotate', 'decision',
  ]);
  assert.deepEqual(buildMockupReviewTourSteps({ pageCount: 1, questionCount: 1 }).map(step => step.id), [
    'annotate', 'questions', 'decision',
  ]);

  const full = buildMockupReviewTourSteps({ pageCount: 2, questionCount: 1 });
  assert.match(full[0].body, /checkmark/i);
  assert.match(full[1].body, /Comment/);
  assert.match(full[1].body, /Highlight text/);
  assert.match(full[2].body, /questions/i);
  assert.match(full[3].body, /Approve/);
  assert.match(full[3].body, /Request changes/);
  assert.doesNotMatch(full.map(step => `${step.title} ${step.body}`).join('\n'), /deliverable|commitment|payload|iframe/i);
});

test('the tour auto-starts once, only for an open review, and storage failures stay quiet', () => {
  for (const state of ['expired', 'revoked'] as const) {
    assert.equal(shouldAutoStartMockupTour({ state, status: 'pending', seen: false }), false);
  }
  assert.equal(shouldAutoStartMockupTour({ state: 'active', status: 'approved', seen: false }), false);
  assert.equal(shouldAutoStartMockupTour({ state: 'active', status: 'changes_requested', seen: false }), false);
  assert.equal(shouldAutoStartMockupTour({ state: 'active', status: 'pending', seen: true }), false);
  assert.equal(shouldAutoStartMockupTour({ state: 'active', status: 'pending', seen: false }), true);
  assert.equal(shouldAutoStartMockupTour({ state: 'active', status: '', seen: false }), false);

  const storage = memoryStorage();
  const token = 'review-token';
  assert.equal(mockupReviewTourStorageKey(token), 'mockup-review-tour:v1:review-token');
  assert.equal(readTourSeen(storage, token), false);
  writeTourSeen(storage, token);
  assert.equal(readTourSeen(storage, token), true);
  assert.equal(storage.getItem(mockupReviewTourStorageKey(token)), '1');
  assert.equal(readTourSeen(null, token), false);
  assert.doesNotThrow(() => writeTourSeen(null, token));

  const blocked: Storage = {
    ...memoryStorage(),
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
  };
  assert.equal(readTourSeen(blocked, token), false);
  assert.doesNotThrow(() => writeTourSeen(blocked, token));

  assert.deepEqual(moveTourStep(0, 3, 1), { index: 1, finished: false });
  assert.deepEqual(moveTourStep(1, 3, -1), { index: 0, finished: false });
  assert.deepEqual(moveTourStep(0, 3, -1), { index: 0, finished: false });
  assert.deepEqual(moveTourStep(2, 3, 1), { index: 2, finished: true });
});

test('the card stays inside desktop and phone viewports, including above the decision bar', () => {
  const cardHeight = 220;
  const scenes: { name: string; viewport: [number, number]; target: Rect; placement: 'above' | 'below' }[] = [
    { name: 'desktop tabs', viewport: [1440, 900], target: { top: 32, left: 860, width: 420, height: 44 }, placement: 'below' },
    { name: 'desktop decision', viewport: [1440, 900], target: { top: 790, left: 0, width: 1440, height: 96 }, placement: 'above' },
    { name: 'phone tabs', viewport: [390, 844], target: { top: 96, left: 16, width: 358, height: 40 }, placement: 'below' },
    { name: 'phone decision', viewport: [390, 844], target: { top: 730, left: 0, width: 390, height: 110 }, placement: 'above' },
    { name: 'phone questions', viewport: [390, 844], target: { top: 150, left: 16, width: 358, height: 360 }, placement: 'below' },
    { name: 'desktop questions bar', viewport: [1440, 900], target: { top: 148, left: 32, width: 900, height: 48 }, placement: 'below' },
    { name: 'phone questions bar', viewport: [390, 844], target: { top: 180, left: 16, width: 358, height: 52 }, placement: 'below' },
  ];
  for (const scene of scenes) {
    const [viewportWidth, viewportHeight] = scene.viewport;
    const placed = placeTourCard({
      target: scene.target,
      viewportWidth,
      viewportHeight,
      cardWidth: tourCardWidth(viewportWidth),
      cardHeight,
    });
    assert.equal(placed.placement, scene.placement, scene.name);
    assert.equal(cardFitsViewport(placed, viewportWidth, viewportHeight, cardHeight), true, scene.name);
    const cardBottom = placed.top + Math.min(cardHeight, placed.maxHeight);
    if (scene.placement === 'above') assert.ok(cardBottom <= scene.target.top, scene.name);
    if (scene.placement === 'below') assert.ok(placed.top >= scene.target.top + scene.target.height, scene.name);
  }
  const crowded = placeTourCard({
    target: { top: 560, left: 16, width: 220, height: 48 },
    viewportWidth: 390,
    viewportHeight: 844,
    cardWidth: 360,
    cardHeight,
    floor: 690,
  });
  assert.equal(crowded.placement, 'above');
  assert.ok(crowded.top + Math.min(cardHeight, crowded.maxHeight) <= 690);
  assert.equal(cardFitsViewport(crowded, 390, 844, cardHeight), true);
  assert.equal(tourCardWidth(390), 360);
  assert.equal(tourCardWidth(1440), 360);
  assert.deepEqual(shiftRect({ top: 100, left: 40, width: 800, height: 500 }, { top: 8, left: 220, width: 180, height: 36 }), {
    top: 108, left: 260, width: 180, height: 36,
  });
  assert.equal(previewToolbarFallback({ top: 180, left: 24, width: 600, height: 400 }).height, 52);
});

test('annotation tools inside the preview frame are the comment spotlight', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/r/review-token' });
  const { document } = dom.window;
  const frame = document.createElement('div');
  const iframe = document.createElement('iframe');
  frame.appendChild(iframe);
  document.body.appendChild(frame);
  setRect(frame, { top: 160, left: 32, width: 900, height: 520 });
  setRect(iframe, { top: 160, left: 32, width: 900, height: 520 });
  const tools = iframe.contentDocument!.createElement('div');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', 'Annotation tools');
  tools.textContent = 'Comment Highlight text';
  iframe.contentDocument!.body.appendChild(tools);
  setRect(tools, { top: 6, left: 210, width: 196, height: 34 });

  assert.deepEqual(readAnnotationToolsRect(frame), { top: 166, left: 242, width: 196, height: 34 });
  dom.window.innerWidth = 1440;
  dom.window.innerHeight = 900;
  assert.deepEqual(resolveTourTargetRect('annotate', frame, { width: 1440, height: 900 }), {
    top: 166, left: 242, width: 196, height: 34,
  });
  iframe.remove();
  assert.deepEqual(resolveTourTargetRect('annotate', frame, { width: 1440, height: 900 }), {
    top: 160, left: 32, width: 900, height: 52,
  });
  dom.window.close();
});

test('the questions spotlight frames the compact bar, not a tall list', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/r/review-token' });
  const { document } = dom.window;
  const section = document.createElement('section');
  const bar = document.createElement('button');
  bar.setAttribute('data-questions-bar', '');
  bar.textContent = 'Questions for you 11 to answer';
  const list = document.createElement('div');
  list.textContent = 'A tall list of questions that should stay outside the spotlight.';
  section.append(bar, list);
  document.body.append(section);
  setRect(section, { top: 148, left: 32, width: 900, height: 640 });
  setRect(bar, { top: 148, left: 32, width: 900, height: 48 });
  section.setAttribute('data-tour', 'questions');
  assert.deepEqual(resolveTourTargetRect('questions', section, { width: 1440, height: 900 }), {
    top: 148, left: 32, width: 900, height: 48,
  });
  bar.removeAttribute('data-questions-bar');
  const capped = resolveTourTargetRect('questions', section, { width: 390, height: 844 });
  assert.ok(capped);
  assert.ok(capped.height < 400, 'a tall list is capped to its top instead of cutting through the middle');
  setRect(bar, { top: 180, left: 16, width: 358, height: 52 });
  bar.setAttribute('data-questions-bar', '');
  const phone = resolveTourTargetRect('questions', bar, { width: 390, height: 844 });
  assert.deepEqual(phone, { top: 180, left: 16, width: 358, height: 52 });
  const placed = placeTourCard({
    target: phone!,
    viewportWidth: 390,
    viewportHeight: 844,
    cardWidth: tourCardWidth(390),
    cardHeight: 220,
    floor: 730,
  });
  assert.equal(cardFitsViewport(placed, 390, 844, 220), true);
  const desktop = placeTourCard({
    target: { top: 148, left: 32, width: 900, height: 48 },
    viewportWidth: 1440,
    viewportHeight: 900,
    cardWidth: tourCardWidth(1440),
    cardHeight: 220,
    floor: 790,
  });
  assert.equal(cardFitsViewport(desktop, 1440, 900, 220), true);
  dom.window.close();
});

test('openTourAfterPress runs on mount and lets an in-progress click finish first', async () => {
  const dom = new JSDOM('<!doctype html><button id="go">Go</button>', { url: 'http://localhost/r/review-token' });
  const doc = dom.window.document;
  let opened = 0;
  const stop = openTourAfterPress(doc, () => { opened += 1; });
  assert.equal(opened, 1);
  stop();

  const button = doc.getElementById('go')!;
  const original = doc.querySelector.bind(doc);
  doc.querySelector = ((selector: string) => selector.includes(':active') ? button : original(selector)) as typeof doc.querySelector;
  opened = 0;
  let clicks = 0;
  button.addEventListener('click', () => { clicks += 1; });
  const cancel = openTourAfterPress(doc, () => { opened += 1; });
  assert.equal(opened, 0);
  button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  doc.dispatchEvent(new dom.window.Event('pointerup'));
  assert.equal(clicks, 1);
  assert.equal(opened, 0);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(opened, 1);
  cancel();
  dom.window.close();
});

function installDom(storage?: Storage) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/r/review-token', pretendToBeVisual: true });
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    navigator: globalThis.navigator,
    Node: globalThis.Node,
    HTMLElement: globalThis.HTMLElement,
    HTMLIFrameElement: globalThis.HTMLIFrameElement,
    KeyboardEvent: globalThis.KeyboardEvent,
    getComputedStyle: globalThis.getComputedStyle,
  };
  const win = dom.window;
  win.innerWidth = 1440;
  win.innerHeight = 900;
  win.Element.prototype.scrollIntoView = () => {};
  globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.document = win.document;
  globalThis.navigator = win.navigator;
  globalThis.Node = win.Node;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.HTMLIFrameElement = win.HTMLIFrameElement;
  globalThis.KeyboardEvent = win.KeyboardEvent;
  globalThis.getComputedStyle = win.getComputedStyle.bind(win);
  if (storage) {
    Object.defineProperty(win, 'localStorage', { configurable: true, get: () => storage });
  }
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  return {
    dom, root, host,
    restore() {
      globalThis.window = previous.window;
      globalThis.document = previous.document;
      globalThis.localStorage = previous.localStorage;
      globalThis.sessionStorage = previous.sessionStorage;
      globalThis.navigator = previous.navigator;
      globalThis.Node = previous.Node;
      globalThis.HTMLElement = previous.HTMLElement;
      globalThis.HTMLIFrameElement = previous.HTMLIFrameElement;
      globalThis.KeyboardEvent = previous.KeyboardEvent;
      globalThis.getComputedStyle = previous.getComputedStyle;
    },
  };
}

async function settle(root: Root, node: React.ReactNode) {
  await act(async () => { root.render(node); });
}

function press(key: string, extras: KeyboardEventInit = {}) {
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extras }));
}

test('first visit opens the tour, dismiss remembers it, and How to review plays it again', async () => {
  const storage = memoryStorage();
  const mounted = installDom(storage);
  try {
    await settle(mounted.root, createElement(PublicMockupReview, {
      token: 'review-token',
      view: view(),
      questions: [{ id: 'question', prompt: 'What are your hours?', mockupPageId: 'page', answer: null }],
    }));
    const tour = () => document.querySelector('[data-testid="mockup-review-tour"]');
    assert.ok(tour(), 'tour opens on the first visit');
    assert.match(tour()!.textContent ?? '', /1 of 4/);
    assert.match(tour()!.textContent ?? '', /Switch between pages/);
    assert.equal(document.activeElement?.textContent?.includes('Switch between pages'), true);

    await act(async () => { press('ArrowRight'); });
    assert.match(tour()!.textContent ?? '', /2 of 4/);
    assert.match(tour()!.textContent ?? '', /Comment and highlight/);
    assert.equal((tour()!.textContent ?? '').includes('Back'), true);

    await act(async () => { press('ArrowLeft'); });
    assert.match(tour()!.textContent ?? '', /1 of 4/);
    assert.equal((tour()!.textContent ?? '').includes('Back'), false);

    await act(async () => { press('Escape'); });
    assert.equal(tour(), null);
    assert.equal(readTourSeen(storage, 'review-token'), true);
    assert.equal(browserLocalStorage(), storage);

    await settle(mounted.root, createElement(PublicMockupReview, {
      token: 'review-token',
      view: view(),
      questions: [{ id: 'question', prompt: 'What are your hours?', mockupPageId: 'page', answer: null }],
    }));
    assert.equal(tour(), null, 'a return visit does not auto-open');

    const replay = [...document.querySelectorAll('button')].find(button => button.textContent === 'How to review');
    assert.ok(replay);
    await act(async () => { replay!.click(); });
    assert.match(tour()!.textContent ?? '', /1 of 4/);
    assert.equal(tour()!.getAttribute('role'), 'dialog');
    assert.equal(tour()!.getAttribute('aria-modal'), 'true');

    await act(async () => { press('ArrowRight'); });
    await act(async () => { press('ArrowRight'); });
    await act(async () => { press('ArrowRight'); });
    assert.match(tour()!.textContent ?? '', /Got it/);
    const gotIt = [...tour()!.querySelectorAll('button')].find(button => button.textContent === 'Got it');
    await act(async () => { gotIt!.click(); });
    assert.equal(tour(), null);
    assert.equal(readTourSeen(storage, 'review-token'), true);
  } finally {
    await act(async () => { mounted.root.unmount(); });
    mounted.restore();
    mounted.dom.window.close();
  }
});

test('a single page with no questions skips those steps, and a closed link never starts the tour', async () => {
  const storage = memoryStorage();
  const mounted = installDom(storage);
  try {
    const single: PublicMockupView = {
      ...view(),
      items: [{ id: 'item', status: 'pending', locked: false, version: { id: 'version', versionNo: 1, payload: {} } }],
    };
    await settle(mounted.root, createElement(PublicMockupReview, { token: 'one-page', view: single }));
    const tour = () => document.querySelector('[data-testid="mockup-review-tour"]');
    assert.match(tour()!.textContent ?? '', /1 of 2/);
    assert.doesNotMatch(tour()!.textContent ?? '', /Switch between pages|Questions for you/);
    assert.match(tour()!.textContent ?? '', /Comment and highlight/);
    const skip = [...tour()!.querySelectorAll('button')].find(button => button.textContent === 'Skip');
    await act(async () => { skip!.click(); });
    assert.equal(readTourSeen(storage, 'one-page'), true);

    await settle(mounted.root, createElement(PublicMockupReview, { token: 'expired-link', view: view('pending', 'expired') }));
    assert.equal(document.querySelector('[data-testid="mockup-review-tour"]'), null);
    assert.equal(document.body.textContent?.includes('How to review'), false);
    assert.match(document.body.textContent ?? '', /This link has expired/);

    await settle(mounted.root, createElement(PublicMockupReview, { token: 'approved-link', view: view('approved') }));
    assert.equal(document.querySelector('[data-testid="mockup-review-tour"]'), null, 'an approved review does not auto-open');
    const replay = [...document.querySelectorAll('button')].find(button => button.textContent === 'How to review');
    await act(async () => { replay!.click(); });
    assert.ok(document.querySelector('[data-testid="mockup-review-tour"]'));
    await act(async () => { press('Escape'); });
  } finally {
    await act(async () => { mounted.root.unmount(); });
    mounted.restore();
    mounted.dom.window.close();
  }
});

test('private browsing that blocks storage still opens and closes the tour', async () => {
  const mounted = installDom();
  Object.defineProperty(mounted.dom.window, 'localStorage', {
    configurable: true,
    get() { throw new Error('blocked'); },
  });
  try {
    await settle(mounted.root, createElement(MockupReviewTour, {
      open: true,
      steps: buildMockupReviewTourSteps({ pageCount: 2, questionCount: 0 }),
      onClose: () => { throw new Error('close should be called by the page, not this render'); },
    }));
    assert.equal(browserLocalStorage(), null);
    assert.match(document.body.textContent ?? '', /Switch between pages/);
    const targets = document.createElement('div');
    targets.innerHTML = '<div data-tour="pages"></div><div data-tour="annotate"></div><div data-tour="decision"></div>';
    document.body.appendChild(targets);
    let closed = 0;
    await settle(mounted.root, createElement(MockupReviewTour, {
      open: true,
      steps: buildMockupReviewTourSteps({ pageCount: 2, questionCount: 0 }),
      onClose: () => { closed += 1; },
    }));
    await act(async () => { press('Escape'); });
    assert.equal(closed, 1);

    await act(async () => { press('ArrowRight'); });
    assert.match(document.body.textContent ?? '', /Comment and highlight/);
    await act(async () => { press('Tab'); });
    const buttons = [...document.querySelectorAll('[data-testid="mockup-review-tour"] button')].map(button => button.textContent);
    assert.deepEqual(buttons, ['Skip', 'Back', 'Next']);
    await act(async () => { press('Tab', { shiftKey: true }); });
    assert.equal(document.activeElement?.textContent, 'Next');
  } finally {
    await act(async () => { mounted.root.unmount(); });
    mounted.restore();
    mounted.dom.window.close();
  }
});

test('a press already in progress is not covered when the tour opens', async () => {
  const storage = memoryStorage();
  const mounted = installDom(storage);
  const pressed = mounted.dom.window.document.createElement('button');
  mounted.dom.window.document.body.appendChild(pressed);
  const original = mounted.dom.window.document.querySelector.bind(mounted.dom.window.document);
  mounted.dom.window.document.querySelector = ((selector: string) => (
    selector.includes(':active') ? pressed : original(selector)
  )) as typeof mounted.dom.window.document.querySelector;
  try {
    await settle(mounted.root, createElement(PublicMockupReview, { token: 'fresh-review', view: view() }));
    assert.equal(document.querySelector('[data-testid="mockup-review-tour"]'), null);
    const approve = [...document.querySelectorAll('button')].find(button => button.textContent === 'Approve');
    assert.ok(approve);
    let clicks = 0;
    approve.addEventListener('click', () => { clicks += 1; });
    await act(async () => {
      approve.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      document.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    assert.equal(clicks, 1);
    assert.ok(document.querySelector('[data-testid="mockup-review-tour"]'));
  } finally {
    await act(async () => { mounted.root.unmount(); });
    mounted.restore();
    mounted.dom.window.close();
  }
});

test('many questions open in a sheet, jump back to the page, and an answer can be cleared', async () => {
  const storage = memoryStorage({ 'mockup-review-tour:v1:many-questions': '1' });
  const mounted = installDom(storage);
  const questions = Array.from({ length: 11 }, (_, index) => ({
    id: `question-${index + 1}`,
    prompt: `Question ${index + 1} about the page copy that needs a real answer from the client`,
    mockupPageId: index === 3 ? 'page-2' : 'page',
    answer: index === 0 ? { kind: 'answer' as const, body: 'Weekdays, nine to five' } : null,
  }));
  const bodies: { kind?: string; body?: string }[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: unknown, init?: { body?: unknown }) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    await settle(mounted.root, createElement(PublicMockupReview, {
      token: 'many-questions', view: view(), questions,
    }));
    assert.equal(document.querySelector('[data-testid="mockup-review-tour"]'), null);
    assert.match(document.body.textContent ?? '', /10 to answer/);
    assert.equal(document.querySelector('[data-testid="client-questions-sheet"]'), null);
    const bar = document.querySelector<HTMLButtonElement>('[data-questions-bar]');
    assert.ok(bar);
    const barHeight = bar.getBoundingClientRect().height;
    await act(async () => { bar.click(); });
    const sheet = document.querySelector('[data-testid="client-questions-sheet"]');
    assert.ok(sheet);
    assert.equal((sheet.textContent?.match(/Question \d+ about the page copy/g) ?? []).length, 11);
    assert.doesNotMatch(sheet.innerHTML, /max-h-\[min\(42dvh/);
    assert.ok(barHeight < 80 || barHeight === 0);

    const details = [...sheet.querySelectorAll('button')].find(button => button.textContent === 'On Details');
    assert.ok(details);
    await act(async () => { details.click(); });
    assert.equal(document.querySelector('[data-testid="client-questions-sheet"]'), null);
    assert.equal(document.querySelector('[aria-selected="true"]')?.textContent?.includes('Details'), true);

    await act(async () => { bar.click(); });
    const openSheet = document.querySelector('[data-testid="client-questions-sheet"]');
    assert.ok(openSheet);
    assert.match(openSheet.textContent ?? '', /Weekdays, nine to five/);
    const clear = [...openSheet.querySelectorAll('button')].find(button => button.textContent === 'Clear answer');
    assert.ok(clear);
    await act(async () => { clear.click(); });
    assert.equal(bodies.at(-1)?.kind, 'clear');
    assert.equal([...document.querySelectorAll('button')].some(button => button.textContent === 'Clear answer'), false);

    const remove = [...document.querySelectorAll('button')].find(button => button.textContent === 'Remove this / not needed');
    await act(async () => { remove!.click(); });
    assert.equal(bodies.at(-1)?.kind, 'remove');
    assert.match(document.body.textContent ?? '', /leave this out/);
    const undo = [...document.querySelectorAll('button')].find(button => button.textContent === 'Undo');
    assert.ok(undo);
    await act(async () => { undo.click(); });
    assert.equal(bodies.at(-1)?.kind, 'clear');
    assert.doesNotMatch(document.body.textContent ?? '', /leave this out/);
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => { mounted.root.unmount(); });
    mounted.restore();
    mounted.dom.window.close();
  }
});

test('staff can undo a hide and clear a client answer from the questions panel', async () => {
  const mounted = installDom();
  const calls: Record<string, unknown>[] = [];
  const questions = [
    {
      id: 'shown', mockupPageId: 'page', placeholder: '[HOURS]', context: 'Open [HOURS] daily',
      prompt: 'What are your business hours?\nPlease include weekends if they differ.',
      visibility: 'client' as const, source: 'detected' as const, addressedAt: null, position: 1,
      answer: { kind: 'answer' as const, body: 'Weekdays, nine to five' },
    },
    {
      id: 'hidden', mockupPageId: null, placeholder: null, context: null,
      prompt: 'Ignore this internal note', visibility: 'dismissed' as const, source: 'custom' as const,
      addressedAt: null, position: 2, answer: null,
    },
  ];
  try {
    await settle(mounted.root, createElement(MockupQuestions, {
      questions, pages, canWrite: true,
      onChange: async body => {
        calls.push(body);
        return body.action === 'scan' ? { inserted: 0 } : { ok: true };
      },
    }));
    const hide = [...document.querySelectorAll('button')].find(button => button.textContent === 'Hide');
    await act(async () => { hide!.click(); });
    assert.match(document.body.textContent ?? '', /Hidden from the client/);
    const undo = [...document.querySelectorAll('button')].find(button => button.textContent === 'Undo');
    assert.ok(undo);
    await act(async () => { undo.click(); });
    const clear = [...document.querySelectorAll('button')].find(button => button.textContent === 'Clear answer');
    await act(async () => { clear!.click(); });
    const scan = [...document.querySelectorAll('button')].find(button => button.textContent === 'Scan pages for blanks');
    await act(async () => { scan!.click(); });
    assert.deepEqual(calls.map(call => call.action), ['dismiss', 'include', 'clear', 'scan']);
    assert.match(document.body.textContent ?? '', /No new blanks found/);
    assert.match(document.body.textContent ?? '', /Restore/);
    const wording = document.querySelector('textarea[aria-label="Question wording"]');
    assert.ok(wording);
    assert.match(wording.getAttribute('class') ?? '', /\[field-sizing:content\]/);
    assert.match(wording.getAttribute('class') ?? '', /text-\[#1A1A1A\]/);
  } finally {
    await act(async () => { mounted.root.unmount(); });
    mounted.restore();
    mounted.dom.window.close();
  }
});
