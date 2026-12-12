'use client';

import { Mark } from '@/components/approved/Mark';
import type {ClientProject} from '@/lib/types';
import { ModeToggle } from '@/components/ui/mode-toggle';
import { useContext } from 'react';
import { ExperienceContext } from './ExperienceContext';

import { useEffect, useState } from 'react';
import { usePathname,useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Menu, ChevronLeft, Search } from 'lucide-react';
import { GlobalSearch } from '@/components/dashboard/GlobalSearch';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { UserMenu } from '@/components/dashboard/UserMenu';

import { dashboardTitle } from '@/lib/dashboard/experience';

export function TopNav({ approvalReview = false,approved,folded,toggle,client }: { approvalReview?: boolean;client?:ClientProject;approved?:boolean;folded?:boolean;toggle?:()=>void }) {
  const path = usePathname();
  const query=useSearchParams();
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

  if(approved) return <>
    <div className={'approved mast'+(folded?' fold':'')}>
      <header>
        <button aria-label="Toggle navigation" onClick={toggle}><Menu/></button>
        <img src="/seo-ops/symbol.svg" alt="" className="productSymbol"/>
        <i>/</i>
        {client?<Link href={'/workspace/'+client.id} className="crumb flex"><Mark client={client} name={client.clientName}/>{client.clientName}<span> / {path.endsWith('/setup') ? 'Guided setup' : (query.get('studio') || query.get('tab') || 'Performance').replaceAll('-', ' ')}</span></Link>:dashboardTitle(path,query.get('view'))}
        <button className="push search" aria-label="Search" aria-keyshortcuts="Meta+k Control+k" onClick={()=>setIsSearchOpen(true)}>
          <Search/><span>Search or run a command</span><kbd className="push">⌘ K</kbd>
        </button>
        <div className="native"><ModeToggle/></div>
        <div className="native"><NotificationBell/></div>
      </header>
    </div>
    <GlobalSearch isOpen={isSearchOpen} onClose={()=>setIsSearchOpen(false)}/>
  </>;
  return (
    <header className={approvalReview ? 'ar-shell-header' : 'hidden lg:flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background px-4'}>
      {pilot && <span className="ops-crumb">{path === '/tasks' ? 'Tasks' : path === '/deliverables' ? 'Deliverables' : path === '/agency' ? 'Search performance' : path === '/workspace' ? 'Clients' : path.startsWith('/workspace/') ? <Link href="/workspace">All clients</Link> : dashboardTitle(path,query.get('view'))}</span>}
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
