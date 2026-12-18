/** First-visit client tour for a public mockup review. Pure and storage-safe. */

export const MOCKUP_REVIEW_TOUR_VERSION = 1;

export type TourStepId = 'pages' | 'annotate' | 'questions' | 'decision';

export type TourStep = {
  id: TourStepId;
  title: string;
  body: string;
};

export type Rect = { top: number; left: number; width: number; height: number };

export type TourCardPlacement = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'above' | 'below';
};

const MARGIN = 12;
const GAP = 16;

export function mockupReviewTourStorageKey(token: string) {
  return `mockup-review-tour:v${MOCKUP_REVIEW_TOUR_VERSION}:${token}`;
}

export function browserLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readTourSeen(storage: Storage | null, token: string) {
  if (!storage) return false;
  try {
    return storage.getItem(mockupReviewTourStorageKey(token)) === '1';
  } catch {
    return false;
  }
}

export function writeTourSeen(storage: Storage | null, token: string) {
  if (!storage) return;
  try {
    storage.setItem(mockupReviewTourStorageKey(token), '1');
  } catch {
    /* Private browsing can reject storage writes. The tour still closes. */
  }
}

export function shouldAutoStartMockupTour(input: {
  state: 'active' | 'expired' | 'revoked';
  status: 'pending' | 'approved' | 'changes_requested' | '';
  seen: boolean;
}) {
  return input.state === 'active'
    && input.status === 'pending'
    && !input.seen;
}

export function buildMockupReviewTourSteps(input: { pageCount: number; questionCount: number }): TourStep[] {
  const steps: TourStep[] = [];
  if (input.pageCount > 1) {
    steps.push({
      id: 'pages',
      title: 'Switch between pages',
      body: 'You can switch between pages here. A checkmark shows which pages you\u2019ve already looked at.',
    });
  }
  steps.push({
    id: 'annotate',
    title: 'Comment and highlight',
    body: 'Click Comment to drop a pin anywhere on the page, or Highlight text to mark specific wording and leave a note.',
  });
  if (input.questionCount > 0) {
    steps.push({
      id: 'questions',
      title: 'Questions for you',
      body: 'Our team flagged a few quick blanks or questions to answer right here.',
    });
  }
  steps.push({
    id: 'decision',
    title: 'Approve or request changes',
    body: 'Once you\u2019ve reviewed the pages, enter your name and click Approve or Request changes.',
  });
  return steps;
}

export function moveTourStep(index: number, count: number, direction: 1 | -1) {
  if (count <= 0) return { index: 0, finished: true };
  const next = index + direction;
  if (direction > 0 && next >= count) return { index: count - 1, finished: true };
  if (next < 0) return { index: 0, finished: false };
  return { index: next, finished: false };
}

export function tourCardWidth(viewportWidth: number) {
  return Math.min(360, Math.max(0, viewportWidth - MARGIN * 2));
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function shiftRect(outer: Rect, inner: Rect): Rect {
  return {
    top: outer.top + inner.top,
    left: outer.left + inner.left,
    width: inner.width,
    height: inner.height,
  };
}

export function toRect(box: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>): Rect {
  return { top: box.top, left: box.left, width: box.width, height: box.height };
}

/** Top strip of the preview frame, where the viewer toolbar sits before it can be measured. */
export function previewToolbarFallback(frame: Rect): Rect {
  return {
    top: frame.top,
    left: frame.left,
    width: frame.width,
    height: Math.min(52, Math.max(frame.height, 0)),
  };
}

export function readAnnotationToolsRect(frame: HTMLElement): Rect | null {
  const iframe = frame.querySelector('iframe:not([aria-hidden="true"])') ?? frame.querySelector('iframe');
  if (!iframe || iframe.tagName !== 'IFRAME') return null;
  let doc: Document | null = null;
  try { doc = (iframe as HTMLIFrameElement).contentDocument; } catch { return null; }
  const inner = doc?.querySelector('[aria-label="Annotation tools"]') ?? doc?.querySelector('header');
  if (!inner || typeof inner.getBoundingClientRect !== 'function') return null;
  const box = inner.getBoundingClientRect();
  if (box.width < 8 || box.height < 8) return null;
  return shiftRect(toRect(iframe.getBoundingClientRect()), toRect(box));
}

/**
 * Open immediately when nothing is being pressed. If a press is already down
 * (hydration landed mid-click), wait until that gesture finishes so the tour
 * does not cover the control the person clicked.
 */
export function openTourAfterPress(doc: Document, open: () => void) {
  let cancelled = false;
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const remove = () => {
    doc.removeEventListener('pointerup', finish, true);
    doc.removeEventListener('pointercancel', finish, true);
    doc.removeEventListener('mouseup', finish, true);
  };
  const finish = () => {
    if (cancelled || started) return;
    started = true;
    remove();
    timer = setTimeout(() => {
      if (!cancelled) open();
    }, 0);
  };
  // :active on html/body matches any press, and some test DOMs mark body active at rest.
  // Only a real control should hold the tour back.
  const pressed = doc.querySelector('button:active, a:active, input:active, textarea:active, select:active, summary:active, [role="button"]:active, [role="tab"]:active');
  if (!pressed) {
    open();
    return () => { cancelled = true; };
  }
  doc.addEventListener('pointerup', finish, true);
  doc.addEventListener('pointercancel', finish, true);
  doc.addEventListener('mouseup', finish, true);
  return () => {
    cancelled = true;
    if (timer !== undefined) clearTimeout(timer);
    remove();
  };
}

/** Keep a tall target's spotlight on its top, so the card still fits on a phone. */
export function capSpotlight(rect: Rect, viewportHeight: number): Rect {
  const maxHeight = Math.max(48, viewportHeight * 0.42);
  return { ...rect, height: Math.min(rect.height, maxHeight) };
}

export function clampRectToViewport(rect: Rect, viewport: { width: number; height: number }, margin = 8): Rect {
  const top = clamp(rect.top, margin, Math.max(margin, viewport.height - margin - 24));
  const left = clamp(rect.left, margin, Math.max(margin, viewport.width - margin - 24));
  const width = Math.max(24, Math.min(rect.width, viewport.width - margin - left));
  const height = Math.max(24, Math.min(rect.height, viewport.height - margin - top));
  return { top, left, width, height };
}

export function resolveTourTargetRect(
  stepId: TourStepId,
  node: HTMLElement,
  viewport: { width: number; height: number },
): Rect | null {
  const box = toRect(node.getBoundingClientRect());
  if (stepId === 'annotate') {
    const tools = readAnnotationToolsRect(node);
    const raw = tools ?? (box.height > 0 && box.width > 0 ? previewToolbarFallback(box) : null);
    return raw ? clampRectToViewport(raw, viewport) : null;
  }
  if (stepId === 'questions') {
    const marked = node.hasAttribute('data-questions-bar') ? node : node.querySelector('[data-questions-bar]');
    const questionsBox = marked && marked !== node ? toRect(marked.getBoundingClientRect()) : box;
    if (questionsBox.width <= 0 || questionsBox.height <= 0) return null;
    const framed = marked ? questionsBox : capSpotlight(questionsBox, viewport.height);
    return clampRectToViewport(framed, viewport);
  }
  if (box.width <= 0 || box.height <= 0) return null;
  return clampRectToViewport(capSpotlight(box, viewport.height), viewport);
}

export function placeTourCard(input: {
  target: Rect;
  viewportWidth: number;
  viewportHeight: number;
  cardWidth: number;
  cardHeight: number;
  /** Lowest y the card may use. Earlier steps stay above the decision bar. */
  floor?: number;
}): TourCardPlacement {
  const width = Math.min(input.cardWidth, Math.max(0, input.viewportWidth - MARGIN * 2));
  const { target } = input;
  const floor = clamp(input.floor ?? input.viewportHeight, MARGIN, input.viewportHeight);
  const belowTop = target.top + target.height + GAP;
  const spaceBelow = floor - GAP - belowTop;
  const spaceAbove = target.top - GAP - MARGIN;
  const placement: 'above' | 'below' = spaceBelow >= input.cardHeight || spaceBelow >= spaceAbove ? 'below' : 'above';
  const available = Math.max(0, placement === 'below' ? spaceBelow : spaceAbove);
  const maxHeight = Math.max(96, Math.min(available > 0 ? available : floor - MARGIN * 2, input.viewportHeight - MARGIN * 2));
  const height = Math.min(input.cardHeight, maxHeight);
  const maxTop = Math.max(MARGIN, Math.min(input.viewportHeight, floor) - GAP - height);
  const top = clamp(placement === 'below' ? belowTop : target.top - GAP - height, MARGIN, maxTop);
  const maxLeft = Math.max(MARGIN, input.viewportWidth - MARGIN - width);
  const left = clamp(target.left + target.width / 2 - width / 2, MARGIN, maxLeft);
  return { top, left, width, maxHeight, placement };
}

export function cardFitsViewport(placement: TourCardPlacement, viewportWidth: number, viewportHeight: number, cardHeight: number) {
  const height = Math.min(cardHeight, placement.maxHeight);
  return placement.top >= MARGIN - 0.5
    && placement.left >= MARGIN - 0.5
    && placement.left + placement.width <= viewportWidth - MARGIN + 0.5
    && placement.top + height <= viewportHeight - MARGIN + 0.5;
}
