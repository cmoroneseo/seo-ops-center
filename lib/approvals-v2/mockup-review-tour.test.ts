import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { PublicMockupReview, type PublicMockupView } from '../../components/approvals-v2/PublicMockupReview.tsx';
import { MockupReviewTour } from '../../components/approvals-v2/MockupReviewTour.tsx';
import {
  buildMockupReviewTourSteps,
  browserLocalStorage,
  cardFitsViewport,
  mockupReviewTourStorageKey,
  moveTourStep,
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
  assert.equal(mockupReviewTourStorageKey(token), 'mockup-review-tour:v2:review-token');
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

async function readyPreview() {
  await act(async () => {
    document.querySelectorAll('iframe').forEach(frame => frame.dispatchEvent(new window.Event('load')));
  });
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
    assert.equal(tour(), null, 'the tour waits until the page preview has loaded');
    await readyPreview();
    assert.ok(tour(), 'tour opens once the preview is on screen');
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
    assert.equal(tour(), null);
    await readyPreview();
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
    await readyPreview();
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
