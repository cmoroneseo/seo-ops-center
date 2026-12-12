'use client';

import { useContext } from 'react';
import { ExperienceContext } from './ExperienceContext';

import { Fragment, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
    Archive,
    Building2,
    CalendarRange,
    ChartNoAxesCombined,
    CheckSquare,
    ChevronDown,
    ClipboardList,
    Clock,
    FileCheck2,
    FileText,
    Flag,
    FolderKanban,
    Globe,
    GraduationCap,
    History,
    Home,
    LayoutDashboard,
    LayoutTemplate,
    Map,
    MoreHorizontal,
    PackageCheck,
    Plug,
    ScanSearch,
    Search,
    Settings,
    Target,
    Users,
    type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMyOverdueCount } from '@/lib/hooks/use-my-overdue-count';
import { MyTasksBadge } from '@/components/dashboard/MyTasksBadge';
import { useClients } from '@/lib/hooks/use-clients';
import { keywordTrackingEnabled } from '@/lib/keyword-tracking/flag';
import { campaignWorkspaceEnabled } from '@/lib/campaign-workspace/flag';
import { pipelineNavEnabled } from '@/lib/nav/pipeline-flag';
import { useAgencyDashboardEnabled } from '@/components/agency-dashboard/use-enabled';
import { useVaultEnabled } from '@/components/vault/use-vault-enabled';
import { useOrganization } from '@/components/providers/organization-provider';
import {
    agencyLinks,
    clientSections,
    clientStatusChip,
    FOOTER_LINKS,
    isAgencyLinkActive,
    isClientLinkActive,
    switchClientHref,
    visibleStaffChildren,
    type StaffLink,
} from '@/lib/nav/staff-shell';
import { ClientSwitcher, type SwitcherClient } from '@/components/dashboard/ClientSwitcher';
import { useSelectedClient } from '@/components/dashboard/use-selected-client';
import { activeSidebarProjectId, isProjectsGridActive } from '@/lib/nav/sidebar-projects';
import { projectsHref } from '@/lib/projects/project-links';
import { SidebarProjects } from '@/components/dashboard/SidebarProjects';
import { ApprovalBadge } from '@/components/approvals-v2/Badge';
import { OrganizationSwitcher } from '@/components/organization-switcher';

const ICONS: Record<string, LucideIcon> = {
    overview: LayoutDashboard,
    'campaign-workspace': Flag,
    plan: Target,
    tasks: CheckSquare,
    projects: FolderKanban,
    deliverables: PackageCheck,
    time: Clock,
    reports: ClipboardList,
    search: Search,
    changes: History,
    opportunities: Search,
    rankings: ChartNoAxesCombined,
    'topical-map': Map,
    content: FileText,
    inventory: ScanSearch,
    approvals: FileCheck2,
    portal: Globe,
    integrations: Plug,
    vault: Archive,
    training: GraduationCap,
    'page-templates': LayoutTemplate,
    settings: Settings,
    home: Home,
    dashboard: LayoutDashboard,
    clients: Users,
    planner: CalendarRange,
};

function RowIcon({ id }: { id: string }) {
    const Icon = ICONS[id] ?? LayoutDashboard;
    return <Icon className="h-4 w-4 shrink-0" aria-hidden />;
}

function navClass(active: boolean) {
    return cn(
        'relative flex h-9 w-full items-center gap-2.5 rounded-lg text-sm transition-colors',
        'justify-center px-0 xl:justify-start xl:px-2.5',
        active
            ? 'bg-primary/15 text-primary'
            : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
    );
}

function NavLink({ link, active, nested = false }: { link: StaffLink; active: boolean; nested?: boolean }) {
    return (
        <Link
            href={link.href}
            title={link.label}
            aria-current={active ? 'page' : undefined}
            className={cn(navClass(active), nested && 'xl:pl-7')}
        >
            {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" aria-hidden />}
            <RowIcon id={link.id} />
            <span className="hidden truncate xl:inline">{link.label}</span>
        </Link>
    );
}

export function Sidebar() {
    const pilot = useContext(ExperienceContext);
    const { organization, memberships, isLoading } = useOrganization();
    const userId = memberships.find(member => member.organizationId === organization?.id)?.userId;
    const count = useMyOverdueCount(organization?.id, userId);
    const overdueCount = userId || isLoading ? count : 0;
    const myTasksLabel = overdueCount
        ? `My Tasks (${overdueCount} of your tasks overdue)`
        : 'My Tasks';
    const { clients, isLoading: clientsLoading } = useClients({ statuses: ['Active', 'Onboarding', 'Paused', 'Cancelled'] });
    const selected = useSelectedClient();
    const agencyDashboard = useAgencyDashboardEnabled();
    const vaultEnabled = useVaultEnabled(organization?.id) === true;
    const keywordTracking = keywordTrackingEnabled();
    const campaignWorkspace = campaignWorkspaceEnabled();
    const pipelineNav = pipelineNavEnabled();
    const [menu, setMenu] = useState<'clients' | 'agency' | 'more' | null>(null);
    const agencyRef = useRef<HTMLDivElement>(null);
    const moreRef = useRef<HTMLDivElement>(null);

    const switcherClients: SwitcherClient[] = clients.map(client => ({
        id: client.id,
        name: client.clientName,
        chip: clientStatusChip(client),
        logoUrl: client.logoUrl,
    }));
    const sections = selected.clientId
        ? clientSections(selected.clientId, { keywordTracking, vault: vaultEnabled, campaignWorkspace, pipelineNav })
        : [];
    const agency = agencyLinks({ agencyDashboard });
    const flags = { keywordTracking, vault: vaultEnabled, campaignWorkspace };
    const myTasksActive = isAgencyLinkActive(selected.pathname, '/tasks');
    const agencyActive = agency.some(link => isAgencyLinkActive(selected.pathname, link.href));

    function hrefFor(clientId: string) {
        return switchClientHref({
            fromPathname: selected.pathname,
            fromSearch: selected.search,
            targetClientId: clientId,
            keywordTracking,
            vaultEnabled,
            campaignWorkspace,
        });
    }

    useEffect(() => {
        setMenu(null);
    }, [selected.pathname, selected.search]);

    useEffect(() => {
        if (!menu) return;
        const close = (event: MouseEvent) => {
            const target = event.target as Node;
            if (menu === 'agency' && agencyRef.current?.contains(target)) return;
            if (menu === 'more' && moreRef.current?.contains(target)) return;
            if (menu === 'clients') return;
            setMenu(null);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setMenu(null);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', onKey);
        };
    }, [menu]);

    return (
        <aside className={cn(pilot ? "ops-sidebar" : "staff-sidebar", "relative z-40 hidden h-full w-[72px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex xl:w-64")}>
            <div className="shrink-0 space-y-2 p-2 xl:p-3">
                <div className={pilot ? "flex flex-col items-center gap-2 xl:items-start xl:px-1" : "flex flex-col items-center gap-1 xl:flex-row xl:items-start xl:gap-2.5 xl:px-1"}>
                    {pilot ? (
                        <Link href="/dashboard" className="ops-logo" aria-label="SEO Ops home" />
                    ) : <Link
                        href="/dashboard"
                        title="SEO Ops"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground"
                    >
                        A
                    </Link>}
                    <div className="min-w-0 w-full xl:flex-1">
                        {!pilot && <Link href="/dashboard" className="hidden text-sm font-semibold leading-tight xl:block">
                            SEO Ops
                        </Link>}
                        <OrganizationSwitcher />
                    </div>
                </div>

                <ClientSwitcher
                    clients={switcherClients}
                    isLoading={isLoading || clientsLoading}
                    selectedId={selected.clientId}
                    recentIds={selected.recentIds}
                    hrefFor={hrefFor}
                    onClear={selected.clear}
                    open={menu === 'clients'}
                    onOpenChange={open => setMenu(open ? 'clients' : null)}
                />

                <div className="space-y-0.5">
                    <NavLink
                        link={{ id: 'home', label: 'Home', href: '/dashboard' }}
                        active={isAgencyLinkActive(selected.pathname, '/dashboard')}
                    />
                    <Link
                        href="/tasks"
                        title={myTasksLabel}
                        aria-label={overdueCount === null ? 'My Tasks (checking overdue tasks)' : myTasksLabel}
                        aria-current={myTasksActive ? 'page' : undefined}
                        className={navClass(myTasksActive)}
                    >
                        {myTasksActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" aria-hidden />}
                        <RowIcon id="tasks" />
                        <span className="sr-only xl:not-sr-only xl:truncate">My Tasks</span>
                        <MyTasksBadge count={overdueCount} className="max-xl:absolute max-xl:right-0 max-xl:top-0" />
                    </Link>
                    <Link href="/approvals" title="Approvals" className={navClass(selected.pathname.startsWith('/approvals'))}>
                        <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden />
                        <span className="hidden xl:inline">Approvals</span>
                        <ApprovalBadge />
                    </Link>
                </div>

                <div ref={agencyRef} className="relative">
                    <button
                        type="button"
                        aria-haspopup="menu"
                        aria-expanded={menu === 'agency'}
                        title="Across clients"
                        onClick={() => setMenu(menu === 'agency' ? null : 'agency')}
                        className={navClass(agencyActive)}
                    >
                        {agencyActive && (
                            <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" aria-hidden />
                        )}
                        <Building2 className="h-4 w-4 shrink-0" aria-hidden />
                        <span className="hidden flex-1 truncate text-left xl:inline">Across clients</span>
                        <ChevronDown className={cn('hidden h-3.5 w-3.5 shrink-0 xl:block', menu === 'agency' && 'rotate-180')} />
                    </button>
                    {menu === 'agency' && (
                        <div role="menu" className="absolute left-0 top-full z-50 mt-1 w-64 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg xl:right-0 xl:w-auto">
                            {agency.map(link => (
                                <span key={link.id} className="block">
                                    <Link
                                        role="menuitem"
                                        href={link.href}
                                        title={link.label}
                                        onClick={() => setMenu(null)}
                                        className={cn(
                                            'flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm',
                                            isAgencyLinkActive(selected.pathname, link.href)
                                                ? 'bg-primary/15 text-primary'
                                                : 'text-popover-foreground hover:bg-muted',
                                        )}
                                    >
                                        <RowIcon id={link.id} />
                                        {link.label}
                                    </Link>
                                    {link.dividerAfter && <div className="my-1 h-px bg-border" />}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3" aria-label="Client">
                {sections.map(section => {
                    const overflowActive = section.overflow?.some(link => isClientLinkActive(selected.pathname, selected.search, link, flags)) ?? false;
                    return (
                        <Fragment key={section.id}>
                            <div className="space-y-0.5">
                                {section.label && section.links.length > 0 && (
                                    <div className="hidden px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground xl:block">
                                        {section.label}
                                    </div>
                                )}
                                {section.links.map(link => {
                                    const isActive = (item: StaffLink) => isClientLinkActive(selected.pathname, selected.search, item, flags);
                                    const active = isActive(link);
                                    const children = visibleStaffChildren(link, isActive);
                                    if (children.length === 0) {
                                        return <NavLink key={link.id} link={link} active={active} />;
                                    }
                                    return (
                                        <div key={link.id} className="space-y-0.5" role="group" aria-label={link.label}>
                                            <NavLink link={link} active={active} />
                                            {children.map(child => (
                                                <NavLink
                                                    key={child.id}
                                                    link={child}
                                                    nested
                                                    active={isActive(child)}
                                                />
                                            ))}
                                        </div>
                                    );
                                })}
                                {section.overflow && section.overflow.length > 0 && (
                                    <div ref={moreRef}>
                                        <button
                                            type="button"
                                            title="More"
                                            aria-expanded={menu === 'more'}
                                            onClick={() => setMenu(current => current === 'more' ? null : 'more')}
                                            className={navClass(overflowActive)}
                                        >
                                            {(overflowActive) && (
                                                <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" aria-hidden />
                                            )}
                                            <MoreHorizontal className="h-4 w-4 shrink-0" aria-hidden />
                                            <span className="hidden truncate xl:inline">More...</span>
                                        </button>
                                        {menu === 'more' && section.overflow.map(link => (
                                            <NavLink
                                                key={link.id}
                                                link={link}
                                                active={isClientLinkActive(selected.pathname, selected.search, link, flags)}
                                            />
                                        ))}
                                    </div>
                                )}
                            </div>
                            {section.id === (pipelineNav ? 'client' : 'workspace') && selected.clientId && (
                                <>
                                    <div className="xl:hidden">
                                        <NavLink
                                            link={{ id: 'projects', label: 'Projects', href: projectsHref(selected.clientId) }}
                                            active={isProjectsGridActive(selected.pathname, selected.search, selected.clientId)
                                                || activeSidebarProjectId(selected.pathname, selected.search, selected.clientId) !== null}
                                        />
                                    </div>
                                    <div className="hidden xl:block">
                                        <SidebarProjects
                                            clientId={selected.clientId}
                                            organizationId={organization?.id}
                                            pathname={selected.pathname}
                                            search={selected.search}
                                        />
                                    </div>
                                </>
                            )}
                        </Fragment>
                    );
                })}
            </nav>

            <div className="shrink-0 space-y-0.5 border-t border-sidebar-border p-2">
                {FOOTER_LINKS.map(link => (
                    <NavLink
                        key={link.id}
                        link={link}
                        active={isAgencyLinkActive(selected.pathname, link.href)}
                    />
                ))}
            </div>
        </aside>
    );
}
