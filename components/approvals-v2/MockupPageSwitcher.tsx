'use client';

import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { mockupPageTitle } from '@/lib/approvals-v2/mockup';

export function MockupPageSwitcher({ pages, pageId, onSelect, visited, anchor, questionCounts }: {
  pages: { id: string; title: string }[];
  pageId: string;
  onSelect: (id: string) => void;
  visited?: readonly string[];
  /** Marks the tab list as a tour target without changing its layout. */
  anchor?: string;
  questionCounts?: Record<string, number>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [pageId]);
  if (pages.length < 2) return null;
  return <div ref={listRef} data-tour={anchor} role="tablist" aria-label="Pages" aria-orientation="horizontal"
    className="flex min-w-0 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto overscroll-x-contain scroll-smooth rounded-full bg-black/[0.05] p-1 [scrollbar-width:none] sm:max-w-[50%] [&::-webkit-scrollbar]:hidden">
    {pages.map(page => {
      const selected = page.id === pageId;
      const seen = !!visited?.includes(page.id);
      const title = mockupPageTitle(page.title);
      const openCount = questionCounts?.[page.id] ?? 0;
      return <button key={page.id} type="button" role="tab" id={`mockup-page-${page.id}`} aria-selected={selected}
        aria-label={openCount ? `${title}, ${openCount} open question${openCount === 1 ? '' : 's'}` : undefined}
        className={`inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA] ${selected ? 'bg-white font-medium text-neutral-950 shadow-[0_1px_1px_rgba(0,0,0,0.04),0_1px_2px_rgba(0,0,0,0.06)]' : 'text-neutral-600 hover:text-neutral-950'}`}
        onClick={event => {
          onSelect(page.id);
          event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
        }}>{title}{openCount > 0 && <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#104CFA] px-1 text-[10px] font-semibold leading-none text-white" aria-hidden>{openCount}</span>}{seen && !selected && <Check className="ml-1.5 size-3.5 text-[#104CFA]" aria-hidden />}{seen && <span className="sr-only">, visited</span>}</button>;
    })}
  </div>;
}
