'use client';

import { useEffect, useRef } from 'react';
import { mockupPageTitle } from '@/lib/approvals-v2/mockup';

export function MockupPageSwitcher({ pages, pageId, onSelect }: {
  pages: { id: string; title: string }[];
  pageId: string;
  onSelect: (id: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [pageId]);
  if (pages.length < 2) return null;
  return <div ref={listRef} role="tablist" aria-label="Pages" aria-orientation="horizontal"
    className="flex min-w-0 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto overscroll-x-contain scroll-smooth rounded-full bg-black/[0.05] p-1 [scrollbar-width:none] sm:max-w-[50%] [&::-webkit-scrollbar]:hidden">
    {pages.map(page => {
      const selected = page.id === pageId;
      return <button key={page.id} type="button" role="tab" id={`mockup-page-${page.id}`} aria-selected={selected}
        className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA] ${selected ? 'bg-white font-medium text-neutral-950 shadow-[0_1px_1px_rgba(0,0,0,0.04),0_1px_2px_rgba(0,0,0,0.06)]' : 'text-neutral-600 hover:text-neutral-950'}`}
        onClick={event => {
          onSelect(page.id);
          event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
        }}>{mockupPageTitle(page.title)}</button>;
    })}
  </div>;
}
