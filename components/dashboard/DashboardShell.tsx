'use client';

import { TimelineProvider } from '@/components/deliverables-timeline/TimelineProvider';
import { OwnerAccess } from '@/components/approved/OwnerAccess';
import { setDesignMode } from '@/app/(dashboard)/design-mode';
import { activeExperience, type Experience } from '@/lib/dashboard/experience';
import { ExperienceContext } from './ExperienceContext';
import { Sidebar } from '@/components/dashboard/Sidebar';
import { MobileNav } from '@/components/dashboard/MobileNav';
import { TopNav } from '@/components/dashboard/TopNav';
import { useOrganization } from '@/components/providers/organization-provider';
import { TimerProvider } from '@/components/providers/timer-provider';
import { ToastGateProvider } from '@/components/providers/toast-gate';
import { TimerNotifications } from '@/components/timer/TimerNotifications';
import { FloatingTimer } from '@/components/timer/FloatingTimer';
import { useClients } from '@/lib/hooks/use-clients';
import { useRouter, usePathname } from 'next/navigation';
import {Rail} from '@/components/approved/Rail';
import {useState,useEffect} from 'react';
import { cn } from '@/lib/utils';
import { isClientWorkspacePath } from '@/lib/nav/staff-shell';
import { FeedbackWidget } from '@/components/feedback/FeedbackWidget';
import { NotepadPanel } from '@/components/notepad/NotepadPanel';
import { RemindersPanel } from '@/components/reminders/RemindersPanel';

export function DashboardShell({
    children,
    experience = null, deliverablesEnabled, designAvailable,
    ownerAccess = null,
    fontClass,
}: {
    ownerAccess?: { organizationId: string; userId: string } | null;
    deliverablesEnabled: boolean; designAvailable: boolean;
    experience?: Experience | null;
    fontClass?: string;
    children: React.ReactNode;
}) {
    const { organization, memberships, isLoading } = useOrganization();
    const { clients } = useClients({ statuses: ['Active'] });
    const router = useRouter();
    const pathname = usePathname();
    const [fold,setFold]=useState(false);
    const [classic,setClassic]=useState(false);
    useEffect(()=>{setFold(false);setClassic(false)},[pathname]);

    useEffect(() => {
        if (!isLoading && !organization && !pathname.startsWith('/setup-organization')) {
            router.push('/setup-organization');
        }
    }, [organization, isLoading, router, pathname]);

    if (isLoading) {
        return <DashboardLoadingSkeleton />;
    }

    if (!organization && !pathname.startsWith('/setup-organization')) {
        return null; // Redirecting
    }

    const reviewClient = /^\/workspace\/([a-f0-9-]+)\/?$/i.exec(pathname)?.[1];
    const canReview = ownerAccess && organization?.id === ownerAccess.organizationId &&
        memberships.some(m => m.organizationId === organization.id && m.userId === ownerAccess.userId && m.role === 'owner') &&
        (pathname === '/dashboard' || pathname === '/workspace' || clients.some(c => c.id === reviewClient));
    const pilot = ownerAccess && designAvailable && activeExperience(experience, organization?.id, pathname);
    const isApprovalReview = /^\/approvals\/[^/]+\/?$/.test(pathname);
    const approved = !!pilot && !classic && !isApprovalReview;
    const themeClass = pilot ? cn('ops-preview', fontClass, pilot.cobalt && 'ops-cobalt') : 'staff-canvas';
    const isSetupPage = pathname.startsWith('/setup-organization');
    const isWorkspace = pathname.startsWith('/workspace');
    const isPlanner = pathname.startsWith('/planner');
    const isCloseBoard = pathname.startsWith('/reports/close');
    const isTraining = pathname.startsWith('/training');

    const timelineClientId = deliverablesEnabled && isClientWorkspacePath(pathname) ? pathname.split('/')[2] : null;
    const shell = (
        <TimelineProvider clientId={timelineClientId} organizationId={organization?.id ?? null}>
        <TimerProvider>
            <ToastGateProvider>
            <ExperienceContext.Provider value={!!pilot}>
            <div className={cn(themeClass, "flex h-screen overflow-hidden bg-background text-foreground")}>
                {approved && <div className={'approved navigation'+(fold?' fold':'')}>
                    <div className="shade" onClick={()=>setFold(false)}/>
                    <Rail clients={clients} close={()=>{if(window.innerWidth<=1040)setFold(false)}} classic={()=>setClassic(true)}/>
                </div>}
                {!approved && !isSetupPage && !isApprovalReview && <Sidebar />}
                {!approved && !isSetupPage && !isApprovalReview && <MobileNav />}
                <div className={cn("flex flex-1 min-w-0 flex-col", isApprovalReview && "ar-shell")}>
                    {!isSetupPage && <TopNav client={clients.find(c=>pathname==='/workspace/'+c.id || pathname==='/workspace/'+c.id+'/setup')} approvalReview={isApprovalReview} approved={approved} folded={fold} toggle={()=>setFold(!fold)} />}
                    <div className="flex flex-1 min-h-0">
                        <main data-approved={approved ? pathname : undefined} data-approval-scroll={isApprovalReview ? "" : undefined} className={cn(
                            "flex-1 min-w-0 overflow-y-auto",
                            // Classic scrollbars are ~15px. Without a stable gutter, opening
                            // Roadmap or Summary shows the bar and shifts the right-aligned
                            // agreement actions. Overlay scrollbars ignore the gutter.
                            isWorkspace && "[scrollbar-gutter:stable]",
                            isSetupPage
                                ? "flex flex-col items-center justify-center"
                                // The planner manages its own scrolling and rails, so it opts out
                                // of the page padding. Mobile still keeps a bottom gap for the floating buttons.
                                : isApprovalReview
                                    ? "p-0 ar-shell-scroll"
                                : isPlanner || isCloseBoard
                                    // pb-[14rem] clears the stacked feedback button (bottom 10.5rem, 2.75rem tall).
                                    ? "overflow-hidden p-0 pt-14 pb-[14rem] lg:pt-0 lg:pb-0"
                                    : isTraining
                                        ? "overflow-y-auto p-0 pb-[14rem] pt-14 lg:pb-0 lg:pt-0 xl:overflow-hidden"
                                    // Base padding, then top/bottom offsets to clear the fixed bars and floating actions (lg:pb-36 = timer + feedback buttons).
                                    : "p-4 sm:p-6 lg:p-8 pt-[calc(3.5rem+1rem)] pb-[14rem] lg:pt-8 lg:pb-36",
                            isClientWorkspacePath(pathname) && "max-lg:pt-[calc(3.5rem+2.75rem+1rem+env(safe-area-inset-top))]"
                        )}>
                            {canReview && !pilot && (
                                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
                                    {designAvailable ? <form action={setDesignMode}>
                                        <button name="mode" value="owner" className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700">Open redesigned workspace</button>
                                    </form> : <span className="font-medium">New experience · Read-only pilot</span>}
                                    <a className="font-semibold text-primary hover:underline" href={reviewClient ? '/experience?client=' + encodeURIComponent(reviewClient) : '/experience'}>Try new experience →</a>
                                </div>
                            )}
                            {children}
                        </main>
                    </div>
                </div>
            </div>
            {!isSetupPage && (
                <div className={cn(themeClass,"contents")}>
                    <FloatingTimer clients={clients} />
                    <TimerNotifications />
                    <FeedbackWidget />
                    <NotepadPanel />
                    <RemindersPanel />
                </div>
            )}
            </ExperienceContext.Provider>
            </ToastGateProvider>
        </TimerProvider>
        </TimelineProvider>
    );
    return pilot && ownerAccess ? <OwnerAccess {...ownerAccess}>{shell}</OwnerAccess> : shell;
}

function DashboardLoadingSkeleton() {
    return (
        <div className="staff-canvas flex h-screen bg-background" role="status" aria-busy="true">
            <span className="sr-only">Loading</span>
            <div className="staff-sidebar hidden w-[72px] border-r border-sidebar-border bg-sidebar lg:block xl:w-64" />
            <div className="flex min-w-0 flex-1 flex-col">
                <div className="h-12 border-b border-border" />
                <div className="flex min-h-0 flex-1">
                    <div className="flex-1 space-y-6 p-8">
                        <div className="h-10 w-56 animate-pulse rounded bg-muted" />
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                            {Array.from({ length: 4 }, (_, index) => (
                                <div key={index} className="h-40 animate-pulse rounded-xl bg-muted" />
                            ))}
                        </div>
                        <div className="h-64 animate-pulse rounded-xl bg-muted" />
                    </div>
                </div>
            </div>
        </div>
    );
}
