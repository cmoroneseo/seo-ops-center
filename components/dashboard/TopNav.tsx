'use client';

import { ModeToggle } from '@/components/ui/mode-toggle';
import { useContext } from 'react';
import { ExperienceContext } from './ExperienceContext';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft, Search } from 'lucide-react';
import { GlobalSearch } from '@/components/dashboard/GlobalSearch';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { UserMenu } from '@/components/dashboard/UserMenu';

export function TopNav({ approvalReview = false }: { approvalReview?: boolean }) {
  const path = usePathname();
  const pilot = useContext(ExperienceContext);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Global shortcuts. Single owner: moved here from Sidebar.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
      // Cmd+Shift+T — open floating timer quick-start
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 't') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('timer:open-quick-start'));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <header className={approvalReview ? 'ar-shell-header' : 'hidden lg:flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background px-4'}>
      {pilot && <span className="ops-crumb">{path === '/tasks' ? 'Tasks' : path === '/deliverables' ? 'Deliverables' : path === '/agency' ? 'Search performance' : path === '/workspace' ? 'Clients' : path.startsWith('/workspace/') ? <Link href="/workspace">All clients</Link> : 'Agency overview'}</span>}
      {approvalReview && <Link href="/approvals" className="ar-shell-back"><ChevronLeft size={20} aria-hidden />Approvals</Link>}
      <button
        onClick={() => setIsSearchOpen(true)}
        className={approvalReview ? 'ar-shell-search' : 'flex w-full max-w-sm items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted transition-colors'}
      >
        <Search className="h-4 w-4" />
        <span className="flex-1 text-left">Search or jump to…</span>
        <kbd className={approvalReview ? undefined : "rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium"}>
          ⌘K
        </kbd>
      </button>

      <div className={`ml-auto flex items-center gap-1 ${approvalReview ? 'ar-shell-user-actions' : ''}`}>
        {approvalReview && <div id="ar-mobile-top-more" />}
        {pilot && <ModeToggle />}
        <NotificationBell approvalReview={approvalReview} />
        <UserMenu />
      </div>

      <GlobalSearch isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
    </header>
  );
}
