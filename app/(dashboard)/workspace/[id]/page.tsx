'use client';

import Link from 'next/link';
import { useContext } from 'react';
import type { WorkDraft } from '@/lib/dashboard/workflow';
import { clientShortcuts } from '@/lib/dashboard/work';
import {SearchView} from '@/components/approved/SearchView';
import { ExperienceContext } from '@/components/dashboard/ExperienceContext';
import { RankingReview } from '@/components/approved/RankingReview';
import { SemrushPositionTracking } from '@/components/reports/SemrushPositionTracking';
import { downloadCsv } from '@/lib/reports/download-csv';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, Suspense } from 'react';
import { useSuppressPlanToasts } from '@/components/providers/toast-gate';
import { seoPlanTabHidesToasts } from '@/lib/toasts/plan-tab';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { MissingClient } from '@/components/workspace/MissingClient';
import { Calendar, Clock, Shield, UserCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ClientNotesPanel } from '@/components/workspace/ClientNotesPanel';
import { ActivityFeed } from '@/components/workspace/ActivityFeed';
import { ReassignModal } from '@/components/workspace/ReassignModal';
import { isClientAtRisk } from '@/lib/utils';
import { AlertTriangle } from 'lucide-react';
import { EngagementOverview } from '@/components/workspace/EngagementOverview';
import { DeliverablesPlanTracker } from '@/components/deliverables/DeliverablesPlanTracker';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import { ClientDeliverablesTab, WorkspaceDeliverablesTab } from '@/components/deliverables/ClientDeliverablesTab';
import { DeliverablesTimeline } from '@/components/deliverables-timeline/DeliverablesTimeline';
import { useDeliverablesTimeline } from '@/components/deliverables-timeline/TimelineProvider';
import { MonthlyPlannerCard } from '@/components/workspace/MonthlyPlannerCard';
import { OpportunitiesTab } from '@/components/opportunities/OpportunitiesTab';
import { TopicalMapTab } from '@/components/workspace/TopicalMapTab';
import { IntegrationsTab } from '@/components/workspace/IntegrationsTab';
import { DeliverablesScopeList } from '@/components/workspace/DeliverablesScopeList';
import { ClientSetupScopeCard } from '@/components/workspace/ClientSetupScopeCard';
import { ClientAiSearchCard } from '@/components/workspace/ClientAiSearchCard';
import { ClientOverviewWidget } from '@/components/workspace/ClientOverviewWidget';
import { ClientWorkspaceCanvas } from '@/components/workspace/canvas/ClientWorkspaceCanvas';
import { workspaceCanvasEnabled } from '@/lib/workspace-canvas/flag';
import { EditClientPanel, ClientAvatar } from '@/components/workspace/EditClientPanel';
import { getClient } from '@/lib/supabase/clients';
import { beginClientOverviewReads } from '@/lib/supabase/client-overview';
import { ClientActionsMenu } from '@/components/workspace/ClientActionsMenu';
import { archivedClientPath, canDeleteClient, notifyClientsChanged } from '@/lib/clients/delete-client';
import { useOrganization } from '@/components/providers/organization-provider';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { useTimer } from '@/components/providers/timer-provider';
import { ClientProject } from '@/lib/types';
import { mergeSavedTask } from '@/lib/tasks/merge-saved-task';
import { clientScopeLabel } from '@/lib/hour-format';
import { Pencil, Play, Pause } from 'lucide-react';
import { TaskListView } from '@/components/tasks/TaskListView';
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal';
import { CreateTaskModal } from '@/components/tasks/CreateTaskModal';
import { useClients } from '@/lib/hooks/use-clients';
import { getTask, getTasksByClient } from '@/lib/supabase/tasks';
import { getLoggedHoursByClient } from '@/lib/supabase/time-logs';
import { Task } from '@/lib/types';
import { MarketingPlanTab } from '@/components/marketing-plan/MarketingPlanTab';
import { ResultsView } from '@/components/marketing-plan/ResultsView';
import { searchReportingEnabled } from '@/lib/search-reporting/flag';
import { useSharedClientKeywords } from '@/components/guided-setup/ClientKeywordProvider';
import { keywordTrackingEnabled } from '@/lib/keyword-tracking/flag';
import { campaignWorkspaceEnabled } from '@/lib/campaign-workspace/flag';
import { identityFromClient } from '@/lib/campaign-workspace/sources';
import { engagementFromClient } from '@/lib/campaign-workspace/briefing';
import { CAMPAIGN_WORKSPACE_TAB, isSeoPlanWorkspaceTab, parseCampaignView, seoPlanWorkSearch, type CampaignView } from '@/lib/campaign-workspace/view';
import { CampaignWorkspace } from '@/components/campaign-workspace/CampaignWorkspace';
import { notifyStaffNav, UNAVAILABLE_MODULE_NOTICE } from '@/lib/nav/staff-shell';
import { parsePlanView, type PlanView } from '@/lib/search-reporting/ledger';
import { BasecampImportModal } from '@/components/workspace/BasecampImportModal';
import { AddOnboardingToPlanButton } from '@/components/marketing-plan/AddOnboardingToPlanButton';
import { NestLinkedTasksControl } from '@/components/marketing-plan/NestLinkedTasksControl';
import { ONBOARDING_IMPORT_HINT } from '@/lib/seo-plan/onboarding-import';
import { ClientPortalStaffPanel } from '@/components/portal/ClientPortalStaffPanel';
import { VaultHeaderPill } from '@/components/vault/VaultHeaderPill';
import { VaultPage } from '@/components/vault/VaultPage';
import { useVaultEnabled } from '@/components/vault/use-vault-enabled';
import { WorkspaceProjects } from '@/components/projects/WorkspaceProjects';
import { StagePlanList } from '@/components/seo-plan/StagePlanList';
import { useSeoPlanStageList } from '@/components/seo-plan/use-seo-plan-stage-list';
import { useSeoPlanV2 } from '@/components/seo-plan/use-seo-plan-v2';
import { seoPlanReadOnly } from '@/lib/seo-plan/read-only';
import { PanelSkeleton } from '@/components/seo-plan/PanelSkeleton';
import { PlanOverviewPanel } from '@/components/seo-plan/PlanOverviewPanel';
import { ClientSetup } from '@/components/onboarding/SetupChecklist';
import { GuidedSetupBanner } from '@/components/guided-setup/GuidedSetupBanner';
import { prefetchClientWorkspace } from '@/lib/seo-plan/prefetch';
import { TaskToolbar } from '@/components/seo-plan/TaskToolbar';
import {
    parseOpportunityRange,
    readOpportunityRoute,
    withOpportunityRange,
    withOpportunityView,
    type OpportunityRange,
    type OpportunityView,
} from '@/lib/opportunities/view';
import { monthKey } from '@/lib/marketing-plan-execution';
import { managerIsAssigned, planHourLabel, planHoursNarrative } from '@/lib/seo-plan/overview';
import { planChooseTaskClass } from '@/lib/seo-plan/row-timer';
import { GLOBAL_TIMER_HINT, GLOBAL_TIMER_LABEL } from '@/lib/timer/attempt-state';
import { ChangeLogTab } from '@/components/change-log/ChangeLogTab';
import { ContentBoard } from '@/components/content/ContentBoard';
import { canEditContent } from '@/lib/content/access';

type Tab = 'overview' | 'projects' | 'campaign' | 'tasks' | 'deliverables' | 'integrations' | 'insights' | 'changes' | 'keyword-rankings' | 'rankings' | 'inventory' | 'topical-map' | 'content' | 'approvals' | 'portal' | 'vault' | 'campaign-workspace';

export default function ClientDetailPage() {
    const [manageClient,setManageClient]=useState(false);
    const pilot = useContext(ExperienceContext);
    const params = useParams();
    const router = useRouter();
    const searchParams = useSearchParams();
    const id = params.id as string;
    const { state: deliverables, refresh: refreshDeliverables } = useDeliverablesTimeline(id);
    const deliverablesStatus = deliverables.status;
    const historyRequested = searchParams.get('deliverablesView') === 'history';
    const sharedKeywords = useSharedClientKeywords(id);
    const showRankings = keywordTrackingEnabled() || sharedKeywords;
    const { organization, memberships } = useOrganization();
    const { clients } = useClients();
    const { isOwner, displayName, isLoading: memberLoading, userId, role } = useCurrentMember();
    const membership = memberships.find((member) => member.userId === userId);
    const vaultEnabled = useVaultEnabled(organization?.id);
    const seoPlanV2 = useSeoPlanV2(organization?.id);
    const v2On = seoPlanV2 === true;
    const stageListOn = useSeoPlanStageList(organization?.id);
    const v2Ref = useRef(v2On);
    v2Ref.current = v2On;
    const [client, setClient] = useState<ClientProject | null | undefined>(undefined); // undefined = loading
    const [showReassign, setShowReassign] = useState(false);
    const [showEditPanel, setShowEditPanel] = useState(false);
    const [activityRefreshKey, setActivityRefreshKey] = useState(0);
    const [activeTab, setActiveTabState] = useState<Tab>('overview');
    const [opportunityView, setOpportunityView] = useState<OpportunityView>('performance');
    const [opportunityRange, setOpportunityRange] = useState<OpportunityRange>(28);
    const [campaignView, setCampaignViewState] = useState<CampaignView>('overview');
    const [planView, setPlanView] = useState<PlanView>('plan');
    useSuppressPlanToasts(seoPlanTabHidesToasts({ activeTab, planView, stageListOn, campaignView }));
    const [importOpen, setImportOpen] = useState(false);
    const importReturnFocus = useRef<HTMLElement | null>(null);
    const setActiveTab = (tab: Tab, extras?: Record<string, string | null>) => {
        if (campaignWorkspaceEnabled() && tab === 'campaign') {
            setActiveTabState('campaign-workspace');
            setCampaignViewState('work');
            const url = new URL(window.location.href);
            url.searchParams.set('tab', CAMPAIGN_WORKSPACE_TAB);
            url.searchParams.set('campaignView', 'work');
            url.searchParams.delete('planView');
            url.searchParams.delete('navNotice');
            for (const [key, value] of Object.entries(extras ?? {})) {
                if (value == null) url.searchParams.delete(key);
                else url.searchParams.set(key, value);
            }
            window.history.replaceState(null, '', url);
            notifyStaffNav();
            return;
        }
        const v2 = v2Ref.current;
        const next: Tab = !v2 && tab === 'tasks' ? 'campaign' : tab;
        setActiveTabState(next);
        if (!v2 && tab === 'tasks') setPlanView('tasks');
        else if (tab === 'campaign' || tab === 'tasks') setPlanView('plan');
        const url = new URL(window.location.href);
        url.searchParams.set('tab', next);
        if (!v2 && tab === 'tasks') url.searchParams.set('planView', 'tasks');
        else url.searchParams.delete('planView');
        for (const [key, value] of Object.entries(extras ?? {})) {
            if (value == null) url.searchParams.delete(key);
            else url.searchParams.set(key, value);
        }
        url.searchParams.delete('navNotice');
        if (next !== 'campaign-workspace') url.searchParams.delete('campaignView');
        window.history.replaceState(null, '', url);
        notifyStaffNav();
    };

    const openCampaignView = (next: CampaignView) => {
        setActiveTabState('campaign-workspace');
        setCampaignViewState(next);
        const url = new URL(window.location.href);
        url.searchParams.set('tab', CAMPAIGN_WORKSPACE_TAB);
        if (next === 'overview') url.searchParams.delete('campaignView');
        else url.searchParams.set('campaignView', next);
        url.searchParams.delete('navNotice');
        window.history.replaceState(null, '', url);
        notifyStaffNav();
    };

    const searchKey = searchParams.toString();

    useLayoutEffect(() => {
        const query = new URLSearchParams(searchKey);
        const tab = query.get('tab');
        const nextSearch = seoPlanWorkSearch(searchKey, campaignWorkspaceEnabled());
        if (nextSearch) {
            setActiveTabState('campaign-workspace');
            setCampaignViewState('work');
            const url = new URL(window.location.href);
            if (isSeoPlanWorkspaceTab(url.searchParams.get('tab'))) {
                url.search = `?${nextSearch}`;
                window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
                notifyStaffNav();
            }
            return;
        }
        const knownTabs = ['overview', 'projects', 'campaign', 'tasks', 'deliverables', 'integrations', 'insights', 'changes', 'keyword-rankings', 'inventory', 'topical-map', 'content', 'portal'];
        if (showRankings) knownTabs.push('rankings');
        if (campaignWorkspaceEnabled()) knownTabs.push(CAMPAIGN_WORKSPACE_TAB);
        const opportunity = readOpportunityRoute(searchKey, { keywordTracking: showRankings });
        if (opportunity.rewrite) {
            const url = new URL(window.location.href);
            if (url.search !== opportunity.rewrite) {
                url.search = opportunity.rewrite;
                window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
                notifyStaffNav();
            }
        }
        if (opportunity.tab) {
            setActiveTabState(opportunity.tab);
            setOpportunityView(opportunity.view);
            setOpportunityRange(parseOpportunityRange(query.get('range')));
        } else if (tab === 'leads' || tab === 'seo-revenue' || (!tab && ['leads', 'seo-revenue'].includes(query.get('source') ?? ''))) {
            setManageClient(false);
            setActiveTabState('overview');
        } else if (tab && knownTabs.includes(tab)) setActiveTabState(tab as Tab);
        if (tab === CAMPAIGN_WORKSPACE_TAB && campaignWorkspaceEnabled()) {
            setCampaignViewState(parseCampaignView(query.get('campaignView')));
        }
        if (tab === CAMPAIGN_WORKSPACE_TAB && !campaignWorkspaceEnabled()) {
            setActiveTabState('overview');
            const url = new URL(window.location.href);
            if (url.searchParams.get('tab') === CAMPAIGN_WORKSPACE_TAB) {
                url.searchParams.set('tab', 'overview');
                url.searchParams.set('navNotice', 'unavailable');
                url.searchParams.delete('campaignView');
                window.history.replaceState(null, '', url);
                notifyStaffNav();
            }
        }
        if (tab === 'tasks') { setActiveTabState('campaign'); setPlanView('tasks'); }
        else setPlanView(parsePlanView(query.get('planView'), searchReportingEnabled()));
        if (!tab && (query.has('range') || query.has('section'))) {
            setActiveTabState('insights');
            setOpportunityView('performance');
            setOpportunityRange(parseOpportunityRange(query.get('range')));
        }
        if (query.has('integrationSuccess') || query.has('integrationError')) setActiveTabState('integrations');
    }, [id, searchKey, showRankings]);

    // The vault tab exists only after the allowlist resolves true. A shared
    // ?tab=vault link stays on Summary while the flag is off.
    useEffect(() => {
        if (vaultEnabled === false) {
            setActiveTabState(current => (current === 'vault' ? 'overview' : current));
            return;
        }
        if (vaultEnabled !== true) return;
        if (new URLSearchParams(window.location.search).get('tab') === 'vault') setActiveTabState('vault');
    }, [vaultEnabled, id]);

    useEffect(() => {
        const query = new URLSearchParams(searchKey);
        const tab = query.get('tab');
        const onOverview = !tab || tab === 'overview';
        if (!onOverview || query.get('setup') !== 'details') return;
        setShowEditPanel(true);
        const url = new URL(window.location.href);
        if (url.searchParams.get('setup') !== 'details') return;
        url.searchParams.delete('setup');
        window.history.replaceState(null, '', url);
        notifyStaffNav();
    }, [searchKey]);

    useEffect(() => {
        const openVault = () => {
            if (vaultEnabled !== true) return;
            setActiveTabState('vault');
        };
        window.addEventListener('vault:navigate', openVault);
        return () => window.removeEventListener('vault:navigate', openVault);
    }, [vaultEnabled]);

    useEffect(() => {
        if (seoPlanV2 !== true) return;
        const query = new URLSearchParams(window.location.search);
        const tab = query.get('tab');
        if (campaignWorkspaceEnabled() && isSeoPlanWorkspaceTab(tab)) return;
        const view = query.get('planView');
        if (tab === 'tasks' || view === 'tasks') setActiveTabState('tasks');
        else if (tab === 'plan') setActiveTabState('campaign');
        else if ((tab === 'campaign' || tab === 'plan') && view === 'results') {
            setActiveTabState('insights');
            setOpportunityView('performance');
        }
    }, [seoPlanV2, id]);
    const [clientTasks, setClientTasks] = useState<Task[]>([]);
    const [loggedHours, setLoggedHours] = useState<number | undefined>(undefined);
    const [calendarDueDate, setCalendarDueDate] = useState<string | undefined>();
    const [hoursMonth, setHoursMonth] = useState<string | null>(null);
    const canvasEnabled = workspaceCanvasEnabled();
    const [tasksLoading, setTasksLoading] = useState(false);
    const [selectedTask, setSelectedTask] = useState<Task | null>(null);
    const [isTaskDetailOpen, setIsTaskDetailOpen] = useState(false);
    const [workDraft, setWorkDraft] = useState<WorkDraft>();
    const [isCreateTaskOpen, setIsCreateTaskOpen] = useState(false);
    const [timerTaskRequired, setTimerTaskRequired] = useState(false);
    const { runningTimer, pause } = useTimer();

    const isThisClientRunning = runningTimer?.clientId === id;

    const handleTimerClick = async () => {
        if (!client) return;
        if (isThisClientRunning && runningTimer) {
            await pause(runningTimer);
        } else {
            setActiveTab('tasks');
            setTimerTaskRequired(true);
        }
    };

    useEffect(() => {
        prefetchClientWorkspace(id);
    }, [id]);

    useEffect(() => {
        const organizationId = organization?.id;
        if (!organizationId) return;
        void beginClientOverviewReads(organizationId, id);
    }, [organization?.id, id]);

    useEffect(() => {
        const organizationId = organization?.id;
        if (!organizationId) return;
        let cancelled = false;
        setClient(undefined);
        getClient(organizationId, id).then((found) => {
            if (!cancelled) setClient(found);
        });
        return () => { cancelled = true; };
    }, [organization?.id, id]);

    const showClientTasks = v2On ? activeTab === 'tasks' : activeTab === 'campaign' && planView === 'tasks';
    useEffect(() => {
        if (!showClientTasks || !id) return;
        let cancelled = false;
        setTasksLoading(true);
        getTasksByClient(id).then(tasks => {
            if (cancelled) return;
            setClientTasks(tasks);
            setTasksLoading(false);
        });
        return () => { cancelled = true; };
    }, [showClientTasks, id]);

    // Budget-consuming hours for this month — excludes internal work and client
    // meetings flagged as not counting toward budget. Re-read whenever confirmed
    // time lands so SEO hours and the feed refresh together.
    useEffect(() => {
        if (!organization?.id || !id) return;
        let cancelled = false;
        if (canvasEnabled) return;
        const month = new Date().toISOString().slice(0, 7);
        getLoggedHoursByClient(organization.id, month, id).then(byClient => {
            if (!cancelled) setLoggedHours(byClient[id] ?? 0);
        });
        return () => { cancelled = true; };
    }, [organization?.id, id, activityRefreshKey, canvasEnabled]);

    useEffect(() => {
        const refresh = () => setActivityRefreshKey(key => key + 1);
        window.addEventListener('client-activity:data-changed', refresh);
        return () => window.removeEventListener('client-activity:data-changed', refresh);
    }, []);

    if (client === undefined) {
        return (
            <div className="space-y-6" aria-busy="true">
                <div className="flex flex-col space-y-4" aria-hidden="true">
                    <div className="h-5 w-40 animate-pulse rounded bg-muted" />
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-center gap-4">
                            <div className="h-16 w-16 shrink-0 animate-pulse rounded-full bg-muted" />
                            <div className="space-y-2">
                                <div className="h-9 w-64 max-w-full animate-pulse rounded bg-muted" />
                                <div className="h-4 w-80 max-w-full animate-pulse rounded bg-muted" />
                            </div>
                        </div>
                        <div className="flex items-center gap-3 pr-2">
                            <div className="h-8 w-24 animate-pulse rounded-full bg-muted" />
                            <div className="h-8 w-28 animate-pulse rounded-lg bg-muted" />
                        </div>
                    </div>
                </div>
                <div className="flex h-10 items-center gap-3 border-b border-border/50" aria-hidden="true">
                    {Array.from({ length: 4 }, (_, index) => (
                        <span key={index} className="h-4 w-16 animate-pulse rounded bg-muted" />
                    ))}
                </div>
                <PanelSkeleton label="Loading client" />
            </div>
        );
    }

    if (client === null) {
        return <MissingClient organizationName={organization?.name} />;
    }

    const scopeMode = client.setupScope?.mode ?? 'monthly';
    const deliverablesPlan = scopeMode === 'deliverables';
    const monthlyBudget = scopeMode === 'monthly' ? client.seoHours || client.retainerConfig?.monthlyHours || 0 : null;
    const monthlyBoard = stageListOn ? (
        <StagePlanList
            clientId={client.id}
            clientName={client.clientName}
            checklistScope={{
                gbp: client.setupScope?.gbp === true,
                listings: client.setupScope?.listings === true,
            }}
        />
    ) : (
        <MarketingPlanTab
            key={v2On ? 'plan-v2' : 'plan-classic'}
            organizationId={organization?.id ?? ''}
            clientId={client.id}
            clientName={client.clientName}
            monthlyBudget={monthlyBudget}
            scopeMode={scopeMode}
            presentation={v2On ? 'v2' : 'classic'}
            checklistScope={{ gbp: client.setupScope?.gbp === true, listings: client.setupScope?.listings === true }}
            readOnly={v2On && seoPlanReadOnly(client.status)}
            hoursNarrative={planHoursNarrative({
                seoHours: client.seoHours,
                scopeMode,
                status: client.status,
                launchDate: client.launchDateOverride ?? client.launchDate,
                month: monthKey(),
            })}
        />
    );

    if (activeTab === 'campaign-workspace' && campaignWorkspaceEnabled()) {
        return (
            <CampaignWorkspace
                clientName={client.clientName}
                organizationId={organization?.id}
                clientId={client.id}
                identity={identityFromClient(client)}
                engagement={engagementFromClient(client)}
                view={campaignView}
                onView={openCampaignView}
                measureOnDemand={pilot}
                headingFromView={pilot}
                monthlyBoard={stageListOn ? monthlyBoard : (
                    // The stage list paints its own light surface. The older checklist
                    // still uses theme tokens, so it keeps a token surface on this canvas.
                    <div className="rounded-xl bg-background p-4 text-foreground">{monthlyBoard}</div>
                )}
            />
        );
    }

    const atRisk = isClientAtRisk(client);

    return (
        <>
        {pilot && activeTab==='overview' && !manageClient && organization?.id===client.organizationId ?
            <><SearchView key={client.id+activityRefreshKey} client={client} clients={clients} create={(draft) => {
                setWorkDraft(draft);
                setIsCreateTaskOpen(true);
            }}/>
            <button className="ml-6 text-sm text-primary" onClick={()=>setManageClient(true)}>Client details & setup</button></> :
        <div className={pilot ? "ops-client space-y-6" : "space-y-6"}>
            {pilot&&manageClient&&<button className="text-sm text-primary" onClick={()=>{setManageClient(false);setActiveTab('overview')}}>← Client overview</button>}
            {/* Header Section */}
            <div className="flex flex-col space-y-4">
                {atRisk && (
                    <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-4 flex items-center gap-3 text-red-500">
                        <AlertTriangle className="h-5 w-5" />
                        <div>
                            <div className="font-semibold">At Risk: Falling Behind Schedule</div>
                            <div className="text-sm text-red-500/80">This client is significantly behind on monthly deliverables.</div>
                        </div>
                    </div>
                )}

                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-center gap-4">
                        <ClientAvatar name={client.clientName} logoUrl={client.logoUrl} size="lg" />
                        <div className="space-y-1">
                        <div className="flex items-center gap-2">
                        <h1 className="text-3xl font-bold tracking-tight neon-gradient-text">{client.clientName}</h1>
                        <button
                            onClick={() => setShowEditPanel(true)}
                            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                            title="Edit client"
                        >
                            <Pencil className="h-4 w-4" />
                        </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
                            {client.launchDate && (
                                <div className="flex items-center gap-1.5">
                                    <Calendar className="h-4 w-4" />
                                    <span>Launched {new Date(client.launchDate.includes('T') ? client.launchDate : client.launchDate + 'T00:00:00').toLocaleDateString()}</span>
                                </div>
                            )}
                            <div className="flex items-center gap-1.5">
                                <Shield className="h-4 w-4" />
                                <span>Tier {client.tier}</span>
                            </div>
                            {deliverablesPlan && activeTab === 'deliverables' && !historyRequested ? (
                                <span className="font-medium">Deliverables</span>
                            ) : deliverablesPlan ? (
                                <details className="min-w-0">
                                    <summary className="cursor-pointer font-medium">Deliverables</summary>
                                    <div className="max-h-72 w-72 max-w-full overflow-y-auto">
                                        <DeliverablesScopeList lines={client.setupScope?.deliverables ?? []} />
                                    </div>
                                </details>
                            ) : <div className="flex items-center gap-1.5">
                                <Clock className="h-4 w-4" />
                                <span>{seoPlanV2 == null ? (
                                    <span className="inline-block h-4 w-28 animate-pulse rounded bg-muted" aria-label="Loading hours" />
                                ) : v2On ? planHourLabel({
                                    seoHours: client.seoHours,
                                    scopeMode,
                                    status: client.status,
                                    launchDate: client.launchDateOverride ?? client.launchDate,
                                    month: monthKey(),
                                }) : clientScopeLabel(client)}</span>
                            </div>}
                            {(v2On || canvasEnabled) && <div className="flex flex-wrap items-center gap-2">
                                <UserCheck className="h-4 w-4" />
                                {v2On && !managerIsAssigned(client.accountManager) ? (
                                    <button type="button" onClick={() => setShowReassign(true)} className="rounded px-1 text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring">Assign manager</button>
                                ) : (
                                    <>
                                        <span>Manager: {client.accountManager || 'Unassigned'}</span>
                                        {isOwner && <button type="button" onClick={() => setShowReassign(true)} className="rounded px-1 text-xs font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">Reassign</button>}
                                    </>
                                )}
                            </div>}
                            {(v2On || canvasEnabled) && client.domain && <a href={/^https?:\/\//i.test(client.domain) ? client.domain : `https://${client.domain}`} target="_blank" rel="noreferrer" className="hover:text-foreground hover:underline">{client.domain}</a>}
                        </div>
                        </div>{/* end inner space-y-1 */}
                    </div>{/* end flex items-center gap-4 (logo + text) */}

                    <div className="flex items-center gap-3 pr-2">
                        <VaultHeaderPill clientId={client.id} organizationId={organization?.id} onOpen={() => setActiveTab('vault')} />
                        <div className={cn(
                            "px-3 py-1 rounded-full text-sm font-medium border",
                            client.status === 'Active' ? "bg-green-500/10 text-green-500 border-green-500/20" :
                                client.status === 'Cancelled' ? "bg-red-500/10 text-red-500 border-red-500/20" :
                                    "bg-yellow-500/10 text-yellow-500 border-yellow-500/20"
                        )}>
                            {client.status}
                        </div>
                        <button
                            onClick={handleTimerClick}
                            title={isThisClientRunning ? 'Pause timer' : GLOBAL_TIMER_HINT}
                            data-choose-task={activeTab === 'campaign' && stageListOn && !isThisClientRunning ? 'secondary' : undefined}
                            className={cn(
                                'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all duration-150',
                                planChooseTaskClass(activeTab === 'campaign' && stageListOn, isThisClientRunning),
                            )}
                        >
                            {isThisClientRunning
                                ? <><Pause className="h-3.5 w-3.5 fill-current" /> Pause</>
                                : <><Play className="h-3.5 w-3.5 fill-current" /> {GLOBAL_TIMER_LABEL}</>
                            }
                        </button>
                        <ClientActionsMenu
                            clientId={client.id}
                            clientName={client.clientName}
                            canDelete={!memberLoading && canDeleteClient(membership?.role)}
                            onDeleted={(name) => {
                                notifyClientsChanged();
                                router.push(archivedClientPath(name));
                            }}
                        />
                    </div>
                </div>
            </div>

            {pilot && organization?.id === client.organizationId && (
                <nav className="ops-client-links" aria-label="Client shortcuts">
                    {clientShortcuts(client.id, campaignWorkspaceEnabled(), searchParams.get('days') === '7' ? 7 : 28).map(({ key, label, href }) => {
                        const current = activeTab === 'campaign' && planView === 'tasks' ? 'tasks' : activeTab;
                        return <Link key={key} aria-current={current === key ? 'page' : undefined} href={href}>{label}</Link>;
                    })}
                </nav>
            )}

            {timerTaskRequired && (
                <p className="-mt-3 text-sm text-muted-foreground">
                    {GLOBAL_TIMER_HINT}
                </p>
            )}

            {/* Edit client slide-over */}
            {showEditPanel && (
                <EditClientPanel
                    client={client}
                    launchDateLocked={!!deliverables.timeline?.hasPieces}
                    launchDateChecking={deliverablesStatus === 'loading' || deliverablesStatus === 'error'}
                    onClose={() => setShowEditPanel(false)}
                    onSaved={(updated) => {
                        if (updated.launchDate !== client.launchDate || updated.setupScope?.mode !== client.setupScope?.mode) refreshDeliverables?.();
                        if (updated.setupScope?.mode !== client.setupScope?.mode) notifyClientsChanged();
                        setClient(updated);
                        setShowEditPanel(false);
                    }}
                />
            )}

            {activeTab === 'overview' && searchParams.get('navNotice') === 'unavailable' && (
                <p className="text-sm text-muted-foreground">{UNAVAILABLE_MODULE_NOTICE}</p>
            )}

            {activeTab === 'overview' && organization?.id === client.organizationId && (
                <Fragment key={`${organization.id}:${client.id}`}>
                    <GuidedSetupBanner clientId={client.id} />
                    <ClientSetup
                        clientId={client.id}
                        organizationId={organization.id}
                        clientName={client.clientName}
                    />
                </Fragment>
            )}

            {/* SEO Marketing Plan tab */}
            {activeTab === 'campaign' && seoPlanV2 === false && !stageListOn && <nav aria-label="SEO Plan sections" className="mb-5 flex flex-wrap items-center gap-2 border-b border-border pb-3">
                {([
                    ['plan', 'Monthly plan'],
                    ['tasks', 'All client tasks'],
                    ...(searchReportingEnabled() ? [['results', 'Results'] as const] : []),
                ] as const).map(([view, label]) => <button key={view} aria-pressed={planView === view} onClick={() => {
                    setPlanView(view);
                    const url = new URL(window.location.href);
                    url.searchParams.set('tab', 'campaign');
                    if (view === 'plan') url.searchParams.delete('planView');
                    else url.searchParams.set('planView', view);
                    window.history.replaceState(null, '', url);
                    notifyStaffNav();
                }} className={cn('rounded-lg px-4 py-2 text-sm font-medium', planView === view ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}>{label}</button>)}
            </nav>}
            {activeTab === 'campaign' && stageListOn && monthlyBoard}
            {(v2On ? activeTab === 'campaign' : activeTab === 'campaign' && planView === 'plan') && !stageListOn && monthlyBoard}

            {!v2On && !stageListOn && activeTab === 'campaign' && planView === 'results' && (
                <ResultsView
                    organizationId={organization?.id ?? ''}
                    clientId={client.id}
                    clientName={client.clientName}
                    clientDomain={client.domain ?? null}
                />
            )}

            {activeTab === 'projects' && organization?.id === client.organizationId && (
                <WorkspaceProjects
                    key={JSON.stringify([client.id, searchParams.get('projectId')])}
                    clientId={client.id}
                    clientName={client.clientName}
                    organizationId={client.organizationId}
                    projectId={searchParams.get('projectId')}
                    create={searchParams.get('newProject') === '1'}
                    stageListOn={stageListOn}
                    userId={userId ?? undefined}
                    onCreated={() => setActiveTab('projects', { newProject: null })}
                />
            )}

            {/* Tasks tab */}
            {(v2On ? activeTab === 'tasks' : activeTab === 'campaign' && planView === 'tasks' && !stageListOn) && (
                <div className="space-y-4">
                    <TaskToolbar
                        clientName={client.clientName}
                        activeCount={clientTasks.filter(t => t.status !== 'done').length}
                        completedCount={clientTasks.filter(t => t.status === 'done').length}
                        overflowImport={v2On}
                        onImport={returnFocusTo => { importReturnFocus.current = returnFocusTo; setImportOpen(true); }}
                        onCreate={() => setIsCreateTaskOpen(true)}
                    />

                    <p className="text-sm text-muted-foreground">{ONBOARDING_IMPORT_HINT} All client work stays here, including ad hoc requests. The SEO Plan shows the work you add to it.</p>
                    {organization && (
                        <AddOnboardingToPlanButton
                            clientId={client.id}
                            organizationId={organization.id}
                            onDone={() => { void getTasksByClient(id).then(setClientTasks); }}
                        />
                    )}
                    <NestLinkedTasksControl
                        clientId={client.id}
                        actorName={displayName}
                        onDone={() => { void getTasksByClient(id).then(setClientTasks); }}
                    />
                    {importOpen && organization && <BasecampImportModal isOpen returnFocusTo={importReturnFocus} onClose={() => setImportOpen(false)} onSuccess={() => {
                        void getTasksByClient(id).then(setClientTasks);
                    }} clientId={client.id} organizationId={organization.id} />}
                    {tasksLoading ? (
                        <div className="text-center py-12 text-muted-foreground text-sm italic">Loading tasks…</div>
                    ) : (
                        <TaskListView
                            tasks={clientTasks}
                            onTaskClick={(task) => {
                                setSelectedTask(task);
                                setIsTaskDetailOpen(true);
                            }}
                            onTaskUpdated={updated => {
                                setClientTasks(prev => prev.map(task => task.id === updated.id ? updated : task));
                                setSelectedTask(current => current?.id === updated.id ? updated : current);
                            }}
                        />
                    )}

                </div>
            )}

            {vaultEnabled === true && activeTab === 'vault' && (
                <VaultPage clientId={client.id} clientName={client.clientName} />
            )}

            {activeTab === 'deliverables' && historyRequested && deliverablesPlan && <ClientSetupScopeCard client={client} />}
            {activeTab === 'deliverables' && client.organizationId === organization?.id && (
                historyRequested && deliverables.status === 'ready' ? (
                    <div className="space-y-3">
                        <Link href={`/workspace/${client.id}?tab=deliverables`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">
                            Back to Classic Deliverables
                        </Link>
                        <DeliverablesTimeline key={client.id} timeline={deliverables.timeline} clientId={client.id} />
                    </div>
                ) : (
                    <div className="space-y-3">
                        {deliverables.status === 'ready' && (
                            <Link href={`/workspace/${client.id}?tab=deliverables&deliverablesView=history`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">
                                View recorded delivery history
                            </Link>
                        )}
                        {historyRequested && deliverables.status === 'loading' && (
                            <p role="status" className="text-sm text-muted-foreground">Loading recorded delivery history…</p>
                        )}
                        {historyRequested && deliverables.status === 'error' && (
                            <div role="alert" className="rounded-xl border border-border bg-card p-5 text-sm">
                                <p>Could not load the deliverables timeline. Classic Deliverables is still available below.</p>
                                <button type="button" className="mt-2 min-h-11 underline underline-offset-2" onClick={refreshDeliverables}>Try again</button>
                            </div>
                        )}
                        {deliverablesPlan && !historyRequested && deliverablesPlanEnabled() ? (
                            <DeliverablesPlanTracker client={client} />
                        ) : (
                            <WorkspaceDeliverablesTab key={scopeMode} client={client} historyRequested={historyRequested} />
                        )}
                    </div>
                )
            )}

            {activeTab === 'keyword-rankings' && client.organizationId === organization?.id && (
                pilot && canEditContent(membership?.role) && !memberLoading ? (
                    <RankingReview
                        key={`${organization.id}:${client.id}`}
                        organizationId={organization.id}
                        clientId={client.id}
                        clientName={client.clientName}
                        site={client.domain ?? undefined}
                        download={downloadCsv}
                        revision={activityRefreshKey}
                        create={draft => { setWorkDraft(draft); setIsCreateTaskOpen(true); }}
                    />
                ) : memberLoading ? <p role="status">Checking ranking access…</p> :
                <SemrushPositionTracking
                    key={`${organization.id}:${client.id}`}
                    organizationId={organization.id}
                    clientId={client.id}
                    clientName={client.clientName}
                    site={client.domain ?? undefined}
                    viewer={pilot ? !canEditContent(membership?.role) : membership?.role === 'viewer'}
                    download={downloadCsv}
                />
            )}

            {activeTab === 'changes' && client.organizationId === organization?.id && (
                <ChangeLogTab
                    key={client.id}
                    createTask={pilot && !memberLoading && canEditContent(membership?.role) ? draft => {
                        if (draft.clientId !== client.id) return;
                        setWorkDraft(draft);
                        setIsCreateTaskOpen(true);
                    } : undefined}
                    clientId={client.id}
                    clientName={client.clientName}
                    example={searchParams.get('example') === '1'}
                    changeId={searchParams.get('change')}
                    view={searchParams.get('view')}
                    screen={searchParams.get('screen')}
                />
            )}

            {(activeTab === 'insights' || activeTab === 'inventory' || activeTab === 'rankings') && client.organizationId === organization?.id && (
                <OpportunitiesTab
                    key={`${organization.id}:${client.id}`}
                    organizationId={organization.id}
                    clientId={client.id}
                    clientName={client.clientName}
                    clients={clients}
                    view={opportunityView}
                    range={opportunityRange}
                    showFreshness={v2On && searchReportingEnabled()}
                    onView={(next) => {
                        const search = withOpportunityView(window.location.search, next, { keywordTracking: showRankings });
                        const route = readOpportunityRoute(search, { keywordTracking: showRankings });
                        if (route.tab) {
                            setActiveTabState(route.tab);
                            setOpportunityView(route.view);
                        }
                        const url = new URL(window.location.href);
                        url.search = search;
                        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
                        notifyStaffNav();
                    }}
                    onRange={(days) => {
                        setOpportunityRange(days);
                        const url = new URL(window.location.href);
                        url.search = withOpportunityRange(window.location.search, days);
                        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
                        notifyStaffNav();
                    }}
                    onConnections={() => setActiveTab('integrations')}
                />
            )}

            {activeTab === 'topical-map' && client.organizationId === organization?.id && (
                <TopicalMapTab
                    organizationId={organization?.id ?? ''}
                    clientId={client.id}
                    clientName={client.clientName}
                    contentPieces={deliverablesPlan ? null : client.setupScope?.contentPieces ?? null}
                />
            )}

            {activeTab === 'content' && client.organizationId === organization?.id && (
                <ContentBoard
                    clientId={client.id}
                    clientName={client.clientName}
                    contentPieces={deliverablesPlan ? null : client.setupScope?.contentPieces ?? null}
                    readOnly={!canEditContent(role)}
                    onEditPlan={() => setShowEditPanel(true)}
                />
            )}



            {activeTab === 'portal' && client.organizationId === organization?.id && (
                <ClientPortalStaffPanel clientId={client.id} clientName={client.clientName} />
            )}

            {/* Integrations tab */}
            {activeTab === 'integrations' && client.organizationId === organization?.id && (
                <Suspense fallback={null}>
                    <IntegrationsTab
                        key={`${organization.id}:${client.id}`}
                        clientId={client.id}
                        clientName={client.clientName}
                        website={client.domain}
                    />
                </Suspense>
            )}

            {/* Summary tab content */}
            {activeTab === 'overview' && deliverablesPlan && <ClientSetupScopeCard client={client} />}
            {activeTab === 'overview' && v2On && (
                <>
                <PlanOverviewPanel
                    clientId={client.id}
                    domain={client.domain}
                    hoursLabel={planHourLabel({
                        seoHours: client.seoHours,
                        scopeMode,
                        status: client.status,
                        launchDate: client.launchDateOverride ?? client.launchDate,
                        month: monthKey(),
                    })}
                    onOpenPlan={() => setActiveTab('campaign', { phase: null })}
                    onOpenTasks={() => setActiveTab('tasks')}
                />
                <ClientAiSearchCard clientId={client.id} />
                <div className="mt-8">
                    <ActivityFeed client={client} refreshKey={activityRefreshKey} />
                </div>
                </>
            )}

            {activeTab === 'overview' && seoPlanV2 === false && canvasEnabled && <>
            <ClientWorkspaceCanvas
                client={client}
                organizationId={organization?.id ?? ''}
                refreshKey={activityRefreshKey}
                onAddWork={(date) => { setCalendarDueDate(date); setIsCreateTaskOpen(true); }}
                onOpenTask={(taskId) => {
                    void getTask(taskId).then(result => {
                        if (!result.task) return;
                        setSelectedTask(result.task);
                        setIsTaskDetailOpen(true);
                    });
                }}
                onOpenPlan={() => setActiveTab('campaign', { phase: null })}
                onViewAllTasks={() => setActiveTab('tasks', { phase: null })}
                onReview={() => { window.location.href = '/approvals'; }}
                onConnections={() => setActiveTab('integrations')}

                onOpenDeliverables={(id) => router.push(id ? `/deliverables?deliverable=${encodeURIComponent(id)}` : '/deliverables')}
                onMonthChange={setHoursMonth}
                selectedMonth={hoursMonth}
            />
            {!deliverablesPlan && <ClientSetupScopeCard client={client} />}
            <ActivityFeed client={client} refreshKey={activityRefreshKey} />
            </>}

            {activeTab === 'overview' && seoPlanV2 === false && !canvasEnabled && <>

            {!deliverablesPlan && <ClientSetupScopeCard client={client} />}
            <ClientOverviewWidget client={client} organizationId={organization?.id ?? ''} />
            <ClientAiSearchCard clientId={client.id} />

            {/* Engagement & Stats */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {!deliverablesPlan && <div className="lg:col-span-2">
                    <EngagementOverview client={client} loggedHours={loggedHours} />
                </div>}
                <div className={cn('grid gap-4', deliverablesPlan ? 'grid-cols-3 lg:col-span-3' : 'grid-cols-2')}>
                    {!deliverablesPlan && <div className="p-4 rounded-xl border border-border/50 bg-card flex flex-col justify-center">
                        <div className="text-sm text-muted-foreground mb-1">Blogs/mo</div>
                        <div className="text-2xl font-bold">
                            {client.blogsDuePerMonth || '—'}
                            {client.blogsDuePerMonth > 0 && <span className="text-sm font-normal text-muted-foreground"> /mo</span>}
                        </div>
                    </div>}
                    <div className="p-4 rounded-xl border border-border/50 bg-card flex flex-col justify-center">
                        <div className="text-sm text-muted-foreground mb-1">Tier</div>
                        <div className="text-2xl font-bold">T{client.tier}</div>
                    </div>
                    <div className="col-span-2 p-4 rounded-xl border border-border/50 bg-card flex items-center justify-between">
                        <div>
                            <div className="text-sm text-muted-foreground mb-1">Account Manager</div>
                            <div className="font-medium">{client.accountManager}</div>
                        </div>
                        <div className="flex items-center gap-2">
                            {isOwner && (
                                <button
                                    onClick={() => setShowReassign(true)}
                                    className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-border hover:border-primary/40 rounded-md px-2.5 py-1.5 transition-all"
                                    title="Reassign account manager"
                                >
                                    <UserCheck className="h-3.5 w-3.5" />
                                    Reassign
                                </button>
                            )}
                            <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center text-sm font-bold text-primary">
                                {(client.accountManager || '?').charAt(0)}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Content */}
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                    <MonthlyPlannerCard client={client} />
                    {!deliverablesPlan && <ClientDeliverablesTab
                        key={scopeMode}
                        organizationId={organization?.id ?? ''}
                        clientId={client.id}
                        clientName={client.clientName}
                        clientDomain={client.domain ?? null}
                    />}
                    <ClientNotesPanel client={client} />
                </div>

                <div className="space-y-6">
                    <div className="rounded-xl border border-border/50 bg-card p-6">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-lg font-semibold">Pending Approvals</h3>
                            {client.approvals.pendingCount > 0 && (
                                <span className="bg-orange-500/10 text-orange-500 text-xs font-medium px-2 py-0.5 rounded-full">
                                    {client.approvals.pendingCount}
                                </span>
                            )}
                        </div>
                        <div className="space-y-3">
                            {client.approvals.items.length > 0 ? (
                                client.approvals.items.map((item) => (
                                    <div key={item.id} className="p-3 rounded-lg bg-muted/30 border border-border/50 text-sm">
                                        <div className="flex items-center justify-between">
                                            <div className="font-medium">{item.title}</div>
                                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground border border-border px-1.5 rounded">
                                                {item.type}
                                            </span>
                                        </div>
                                        <div className="text-muted-foreground text-xs mt-1 flex items-center gap-1">
                                            <Clock className="w-3 h-3" />
                                            Sent {new Date(item.sentDate.includes('T') ? item.sentDate : item.sentDate + 'T00:00:00').toLocaleDateString()}
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="text-sm text-muted-foreground italic text-center py-4">
                                    No pending approvals
                                </div>
                            )}
                        </div>
                    </div>
                    <ActivityFeed client={client} refreshKey={activityRefreshKey} />
                </div>
            </div>

            </> /* end overview tab */}

        </div>}
            <TaskDetailModal
                task={selectedTask}
                isOpen={isTaskDetailOpen}
                onClose={() => setIsTaskDetailOpen(false)}
                onUpdate={(updated) => {
                    setClientTasks(prev => prev.map(t => t.id === updated.id ? mergeSavedTask(t, updated) : t));
                    setSelectedTask(current => current && current.id === updated.id ? mergeSavedTask(current, updated) : updated);
                    setActivityRefreshKey(key => key + 1);
                }}
            />
            <CreateTaskModal
                isOpen={isCreateTaskOpen}
                onClose={() => { setIsCreateTaskOpen(false); setCalendarDueDate(undefined); setWorkDraft(undefined); }}
                {...(workDraft?.clientId === client.id && workDraft ? {
                    defaultCategory: workDraft.category ?? 'technical',
                    defaultTitle: workDraft.title,
                    defaultDescription: workDraft.description,
                    defaultTags: workDraft.tags,
                } : {})}
                onCreated={(created) => {
                    if (created.clientId === client.id) setClientTasks(prev => [created, ...prev]);
                    setActivityRefreshKey(key => key + 1);
                }}
                organizationId={organization?.id ?? ''}
                defaultDueDate={calendarDueDate}
                defaultClientId={client.id}
                defaultClientName={client.clientName}
                clients={clients}
            />

            {/* Reassign Modal */}
            {showReassign && (
                <ReassignModal
                    client={client}
                    currentManager={client.accountManager}
                    onClose={() => setShowReassign(false)}
                    onSuccess={(newManager, newManagerId) => {
                        setClient({ ...client, accountManager: newManager, accountManagerId: newManagerId });
                        setShowReassign(false);
                        setActivityRefreshKey(k => k + 1);
                    }}
                />
            )}
        </>
    );
}
