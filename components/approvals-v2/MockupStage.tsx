'use client';

import { useEffect, useRef, useState } from 'react';
import { planMockupFrames, retainFrameCache } from '@/lib/approvals-v2/mockup-frame';

export interface MockupQuestionState {
  id: string;
  mockupPageId: string | null;
  addressed?: boolean;
  visibility?: string;
  answer?: { kind: 'answer' | 'remove'; body: string | null } | null;
}

export function MockupStage({ pageIds, pageId, src, title, className = '', onReady, onOpenPage, onQuestions }: {
  pageIds: readonly string[];
  pageId: string;
  src: (id: string) => string;
  title: string;
  className?: string;
  onReady?: () => void;
  onOpenPage?: (pageId: string, questionId: string | null) => void;
  onQuestions?: (questions: MockupQuestionState[]) => void;
}) {
  const plan = planMockupFrames(pageIds, pageId);
  const mountKey = plan.mount.join('\n');
  const mountRef = useRef(plan.mount);
  mountRef.current = plan.mount;
  const [ready, setReady] = useState<Record<string, true>>({});
  useEffect(() => {
    setReady(current => retainFrameCache(current, mountKey.split('\n')));
  }, [mountKey]);
  const live = retainFrameCache(ready, plan.mount);
  const visibleReady = !!live[plan.active];
  useEffect(() => {
    if (visibleReady) onReady?.();
  }, [onReady, visibleReady]);
  useEffect(() => {
    if (!onOpenPage && !onQuestions) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        source?: string; type?: string; pageId?: unknown; questionId?: unknown; questions?: unknown;
      } | null;
      if (!data || data.source !== 'seo-ops-mockup') return;
      if (data.type === 'open-question' && typeof data.pageId === 'string') {
        onOpenPage?.(data.pageId, typeof data.questionId === 'string' ? data.questionId : null);
        return;
      }
      if (data.type === 'question-state' && Array.isArray(data.questions)) {
        onQuestions?.(data.questions.flatMap(row => {
          if (!row || typeof row !== 'object') return [];
          const item = row as MockupQuestionState;
          if (typeof item.id !== 'string') return [];
          return [{
            id: item.id,
            mockupPageId: typeof item.mockupPageId === 'string' ? item.mockupPageId : null,
            addressed: item.addressed === true,
            visibility: item.visibility === 'dismissed' ? 'dismissed' : 'client',
            answer: item.answer?.kind === 'answer' || item.answer?.kind === 'remove' ? item.answer : null,
          }];
        }));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onOpenPage, onQuestions]);
  return <div className={`relative bg-white ${className}`} aria-busy={!visibleReady}>
    <p className="sr-only" role="status">{visibleReady ? '' : 'Loading the page'}</p>
    {!visibleReady && <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-black/[0.06]" aria-hidden>
      <div className="h-full w-1/3 animate-pulse bg-[#104CFA]" />
    </div>}
    {plan.mount.map(id => {
      const shown = id === plan.active && visibleReady;
      return <iframe key={id} src={src(id)} title={shown ? title : ''} aria-hidden={!shown} tabIndex={shown ? undefined : -1}
        onLoad={() => setReady(current => {
          const mount = mountRef.current;
          const kept = retainFrameCache(current, mount);
          return mount.includes(id) ? { ...kept, [id]: true } : kept;
        })}
        className={`absolute inset-0 h-full w-full border-0 bg-white motion-reduce:transition-none ${visibleReady ? 'transition-opacity duration-200 ease-out' : ''} ${shown ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />;
    })}
  </div>;
}
