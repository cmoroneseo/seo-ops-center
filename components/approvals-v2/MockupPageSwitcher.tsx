'use client';

export function MockupPageSwitcher({ pages, pageId, onSelect }: {
  pages: { id: string; title: string }[];
  pageId: string;
  onSelect: (id: string) => void;
}) {
  if (pages.length < 2) return null;
  return <div role="tablist" aria-label="Pages" className="inline-flex max-w-full flex-wrap gap-0.5 rounded-full bg-black/[0.05] p-1">
    {pages.map(page => {
      const selected = page.id === pageId;
      return <button key={page.id} type="button" role="tab" id={`mockup-page-${page.id}`} aria-selected={selected}
        className={`min-h-9 rounded-full px-3.5 text-sm transition-colors ${selected ? 'bg-white font-medium text-neutral-950 shadow-sm' : 'text-neutral-600 hover:text-neutral-950'}`}
        onClick={() => onSelect(page.id)}>{page.title}</button>;
    })}
  </div>;
}
