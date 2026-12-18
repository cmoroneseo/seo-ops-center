'use client';

import { useEffect, useRef, useState } from 'react';
import { planMockupFrames, retainFrameCache } from '@/lib/approvals-v2/mockup-frame';

export function MockupStage({ pageIds, pageId, src, title, className = '', onReady, onOpenPage }: {
  pageIds: readonly string[];
  pageId: string;
  src: (id: string) => string;
  title: string;
  className?: string;
  onReady?: () => void;
  onOpenPage?: (pageId: string, questionId: string | null) => void;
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
    if (!onOpenPage) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { source?: string; type?: string; pageId?: unknown; questionId?: unknown } | null;
      if (!data || data.source !== 'seo-ops-mockup' || data.type !== 'open-question' || typeof data.pageId !== 'string') return;
      onOpenPage(data.pageId, typeof data.questionId === 'string' ? data.questionId : null);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onOpenPage]);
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
