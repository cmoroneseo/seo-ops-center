'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  moveTourStep,
  placeTourCard,
  resolveTourTargetRect,
  tourCardWidth,
  type Rect,
  type TourStep,
  type TourStepId,
} from './mockup-review-tour';

function sameRect(a: Rect | null, b: Rect | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5
    && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

function focusableIn(node: HTMLElement) {
  return [...node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea')]
    .filter(element => !element.hasAttribute('disabled') && element.tabIndex >= 0);
}

function useTargetRect(stepId: TourStepId | null) {
  const [rect, setRect] = useState<Rect | null>(null);
  useLayoutEffect(() => {
    if (!stepId) return;
    let stopped = false;
    const measure = () => {
      if (stopped) return;
      const node = document.querySelector(`[data-tour="${stepId}"]`)
        ?? (stepId === 'questions' ? document.querySelector('[data-tour="annotate"]') : null);
      const next = node instanceof HTMLElement
        ? resolveTourTargetRect(stepId, node, { width: window.innerWidth, height: window.innerHeight })
        : null;
      setRect(current => sameRect(current, next) ? current : next);
    };
    measure();
    const node = document.querySelector(`[data-tour="${stepId}"]`)
      ?? (stepId === 'questions' ? document.querySelector('[data-tour="annotate"]') : null);
    const observer = typeof ResizeObserver === 'undefined' || !(node instanceof HTMLElement)
      ? null
      : new ResizeObserver(measure);
    if (node instanceof HTMLElement) observer?.observe(node);
    window.addEventListener('resize', measure);
    const iframe = node?.querySelector('iframe');
    iframe?.addEventListener('load', measure);
    const retry = window.setTimeout(measure, 350);
    return () => {
      stopped = true;
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      iframe?.removeEventListener('load', measure);
      window.clearTimeout(retry);
    };
  }, [stepId]);
  return rect;
}

export function MockupReviewTour({ open, steps, onClose }: {
  open: boolean;
  steps: readonly TourStep[];
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [cardHeight, setCardHeight] = useState(228);
  const titleId = useId();
  const bodyId = useId();
  const maskId = useId().replace(/:/g, '');
  const cardRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const wasOpen = useRef(false);
  onCloseRef.current = onClose;

  const safeIndex = steps.length === 0 ? 0 : Math.min(index, steps.length - 1);
  const step = steps[safeIndex];
  const rect = useTargetRect(open && step ? step.id : null);

  useEffect(() => {
    if (open && !wasOpen.current) setIndex(0);
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      document.body.style.overflow = previous;
      const back = restoreRef.current;
      restoreRef.current = null;
      back?.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    headingRef.current?.focus({ preventScroll: true });
  }, [open, safeIndex, step?.id]);

  useEffect(() => {
    if (!open || !step) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        const moved = moveTourStep(safeIndex, steps.length, event.key === 'ArrowRight' ? 1 : -1);
        if (moved.finished) onCloseRef.current();
        else setIndex(moved.index);
        return;
      }
      if (event.key !== 'Tab') return;
      const node = cardRef.current;
      if (!node) return;
      const focusable = focusableIn(node);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && node.contains(active);
      if (event.shiftKey && (!inside || active === first || active === headingRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, safeIndex, step, steps.length]);

  useLayoutEffect(() => {
    if (!open) return;
    const measured = cardRef.current?.getBoundingClientRect().height ?? 0;
    if (measured > 0 && Math.abs(measured - cardHeight) > 1) setCardHeight(Math.ceil(measured));
  }, [open, safeIndex, cardHeight, rect, step?.id]);

  if (!open || !step || typeof document === 'undefined') return null;

  const viewport = {
    width: window.innerWidth || document.documentElement.clientWidth || 360,
    height: window.innerHeight || document.documentElement.clientHeight || 640,
  };
  const width = tourCardWidth(viewport.width);
  const target = rect ?? { top: viewport.height * 0.38, left: viewport.width / 2, width: 0, height: 0 };
  const barTop = document.querySelector('[data-tour="decision"]')?.getBoundingClientRect().top ?? 0;
  const floor = step.id !== 'decision' && barTop > 80 ? barTop : viewport.height;
  const placed = placeTourCard({
    target,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    cardWidth: width,
    cardHeight,
    floor,
  });
  const last = safeIndex === steps.length - 1;

  function go(direction: 1 | -1) {
    const moved = moveTourStep(safeIndex, steps.length, direction);
    if (moved.finished) onClose();
    else setIndex(moved.index);
  }

  return createPortal(
    <div className="fixed inset-0 z-[80] overflow-hidden">
      <div className="absolute inset-0" aria-hidden />
      {rect && <Spotlight rect={rect} viewport={viewport} maskId={maskId} />}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-testid="mockup-review-tour"
        data-step={step.id}
        className="fixed flex flex-col rounded-2xl border border-black/[0.06] bg-white text-[#1A1A1A] shadow-[0_1px_1px_rgba(26,26,26,0.04),0_18px_50px_rgba(26,26,26,0.16)] outline-none"
        style={{ top: placed.top, left: placed.left, width: placed.width, maxHeight: placed.maxHeight }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4">
          <p className="text-[13px] font-medium text-[#3F3F3A]">{safeIndex + 1} of {steps.length}</p>
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="mt-1 text-[17px] font-semibold tracking-tight outline-none">
            <span className="sr-only">Step {safeIndex + 1} of {steps.length}. </span>
            {step.title}
          </h2>
          <p id={bodyId} className="mt-1.5 text-sm leading-6 text-[#3F3F3A]">{step.body}</p>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <button type="button" onClick={onClose} className="rounded-full px-2.5 py-1.5 text-sm font-medium text-[#3F3F3A] hover:bg-black/[0.05] hover:text-[#1A1A1A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA]">
            Skip
          </button>
          <div className="flex items-center gap-1.5">
            {safeIndex > 0 && <button type="button" onClick={() => go(-1)} className="h-10 rounded-full px-3.5 text-sm font-medium text-[#1A1A1A] hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA]">
              Back
            </button>}
            <button type="button" onClick={() => go(1)} className="h-10 rounded-full bg-[#104CFA] px-4 text-sm font-medium text-white hover:bg-[#0B3FE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA] focus-visible:ring-offset-2">
              {last ? 'Got it' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Spotlight({ rect, viewport, maskId }: {
  rect: Rect;
  viewport: { width: number; height: number };
  maskId: string;
}) {
  const pad = 6;
  const top = Math.max(8, rect.top - pad);
  const left = Math.max(8, rect.left - pad);
  const width = Math.max(24, Math.min(rect.width + pad * 2, viewport.width - 8 - left));
  const height = Math.max(24, Math.min(rect.height + pad * 2, viewport.height - 8 - top));
  return <div aria-hidden className="pointer-events-none absolute inset-0">
    <svg className="absolute inset-0 h-full w-full">
      <defs>
        <mask id={maskId}>
          <rect width="100%" height="100%" fill="white" />
          <rect x={left} y={top} width={width} height={height} rx="16" fill="black" />
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="rgba(26,26,26,0.42)" mask={`url(#${maskId})`} />
    </svg>
    <div
      data-testid="mockup-tour-spot"
      className="absolute rounded-2xl border-2 border-[#104CFA] motion-safe:transition-[top,left,width,height] motion-safe:duration-300 motion-safe:ease-out motion-reduce:transition-none"
      style={{
        top, left, width, height,
        boxShadow: '0 0 0 6px rgba(16,76,250,0.16)',
      }}
    />
  </div>;
}
