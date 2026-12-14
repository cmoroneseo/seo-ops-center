'use client';

import { useContext } from 'react';
import {SearchView} from '@/components/approved/SearchView';
import { ExperienceContext } from '@/components/dashboard/ExperienceContext';
import { ClientDirectory } from '@/components/workspace/ClientDirectory';
import { ClientTable } from '@/components/workspace/ClientTable';
import { ArchivedClientNotice } from '@/components/workspace/ArchivedClientNotice';
import { readArchivedClientNotice } from '@/lib/clients/delete-client';
import { AddClientModal } from '@/components/workspace/AddClientModal';
import { CSVImportModal } from '@/components/workspace/CSVImportModal';
import { BasecampImportModal } from '@/components/workspace/BasecampImportModal';
import { PlanningTable } from '@/components/workspace/PlanningTable';
import { ClientProject, MonthlyPlan } from '@/lib/types';
import { DEFAULT_CLIENT_STATUS_FILTER, matchesClientStatus, type ClientStatusFilter } from '@/lib/workspace/client-status-filter';
import { buildManagerOptions, matchesManager, isMyClient } from '@/lib/workspace/client-managers';
import { useManagerIdentities } from '@/lib/hooks/use-manager-identities';
import { cn } from '@/lib/utils';
import { Search, Filter, Plus, X, LayoutList, CalendarRange, User } from 'lucide-react';
import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { getClients } from '@/lib/supabase/clients';
import { loadWorkspaceClientOverview } from '@/lib/supabase/workspace-client-overview';
import { buildClientOverviewSummaries, type WorkspaceClientOverview } from '@/lib/workspace/client-overview-summary';
import { getMonthlyPlans } from '@/lib/supabase/monthly-plans';
import { useOrganization } from '@/components/providers/organization-provider';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';

export default function WorkspacePage() {
    const [manage,setManage]=useState(false);
    const pilot = useContext(ExperienceContext);
    const { organization, isLoading: organizationLoading } = useOrganization();
    const { userId, displayName, email, isOwner } = useCurrentMember();
    const [clients, setClients] = useState<ClientProject[]>([]);
    const [plans, setPlans] = useState<MonthlyPlan[]>([]);
    const [loadedOrganizationId, setLoadedOrganizationId] = useState<string>();
    const [overviewByClient, setOverviewByClient] = useState<Record<string, WorkspaceClientOverview>>();
    const loadVersion = useRef(0);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState<ClientStatusFilter>(DEFAULT_CLIENT_STATUS_FILTER);
    const [managerFilter, setManagerFilter] = useState<string>('All');
    const [isAddModalOpen, setIsAddModalOpen] = useState(false);

    // The empty client switcher links here so owners land in the add form.
    useEffect(() => {
        if (!isOwner) return;
        const params = new URLSearchParams(window.location.search);
        if (params.get('addClient') !== '1') return;
        setIsAddModalOpen(true);
        params.delete('addClient');
        const next = params.toString();
        const path = window.location.pathname;
        window.history.replaceState(null, '', next ? `${path}?${next}` : path);
    }, [isOwner]);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [bcImportTarget, setBcImportTarget] = useState<{ clientId: string; orgId: string } | null>(null);
    const [viewMode, setViewMode] = useState<'list' | 'planning'>('list');
    const [myClientsPreference, setMyClientsPreference] = useState<boolean | null>(null);
    const [archivedNotice, setArchivedNotice] = useState<string | null>(null);
    // The role loads asynchronously. Derive its default until the user chooses a filter.
    const myClientsOnly = myClientsPreference ?? !isOwner;
    const organizationId = organization?.id;
    const managerMembers = useManagerIdentities(organizationId);

    const fetchClients = useCallback(async () => {
        if (!organizationId) return;
        const version = ++loadVersion.current;
        const [data, planData, overview] = await Promise.all([
            getClients(organizationId),
            getMonthlyPlans(organizationId),
            loadWorkspaceClientOverview(organizationId).catch(error => {
                console.error('Error loading workspace client overview:', error);
                return null;
            }),
        ]);
        if (version !== loadVersion.current) return;
        setClients(data);
        setPlans(planData);
        setOverviewByClient(overview ? buildClientOverviewSummaries(data, overview) : undefined);
        setLoadedOrganizationId(organizationId);
    }, [organizationId]);

    useEffect(() => {
        void fetchClients();
        return () => { loadVersion.current += 1; };
    }, [fetchClients]);

    useEffect(() => {
        const name = readArchivedClientNotice(window.location.search);
        if (!name) return;
        setArchivedNotice(name);
        const params = new URLSearchParams(window.location.search);
        params.delete('clientArchived');
        const next = params.toString();
        window.history.replaceState(null, '', next ? `${window.location.pathname}?${next}` : window.location.pathname);
    }, []);

    const handleClientCreated = useCallback(() => {
        // Show the newly created onboarding client even if the user was browsing another filter.
        setStatusFilter(DEFAULT_CLIENT_STATUS_FILTER);
        setSearchQuery('');
        setManagerFilter('All');
        setMyClientsPreference(false);
        // Refresh in place so the modal's saved confirmation and Open client action stay mounted.
        void fetchClients();
    }, [fetchClients]);

    const managers = useMemo(() => buildManagerOptions(clients, managerMembers), [clients, managerMembers]);

    // Filter clients
    const filteredClients = useMemo(() => {
        const selectedManager = managers.find((manager) => manager.value === managerFilter);

        return clients.filter(client => {
            const matchesSearch =
                client.clientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                client.accountManager.toLowerCase().includes(searchQuery.toLowerCase());
            const matchesStatus = matchesClientStatus(client.status, statusFilter);
            const matchesManagerFilter = managerFilter === 'All' || !!selectedManager && matchesManager(client, selectedManager, clients, managerMembers);
            const matchesMine = !myClientsOnly || isMyClient(client, {id:userId,name:displayName,email}, clients, managerMembers);
            return matchesSearch && matchesStatus && matchesManagerFilter && matchesMine;
        });
    }, [clients, searchQuery, statusFilter, managerFilter, myClientsOnly, userId, displayName, email, managers, managerMembers]);

    if (organizationLoading || loadedOrganizationId !== organizationId) return <div className="p-8">Loading client workspace...</div>;

    const table = <ClientTable clients={filteredClients} overviewByClient={overviewByClient} />;
    return (
        <>
        {pilot&&!manage ? <SearchView directory clients={filteredClients} manage={()=>setManage(true)}/> :
        <div className={pilot ? "ops-clients" : "space-y-8"}>
            {pilot&&<button className="text-primary" onClick={()=>setManage(false)}>← Client performance</button>}
            {archivedNotice && <ArchivedClientNotice name={archivedNotice} onDismiss={() => setArchivedNotice(null)} />}
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                    {pilot ? <h1>Clients</h1> : <h2 className="text-3xl font-bold tracking-tight neon-gradient-text">Workspace</h2>}
                    <p className="text-muted-foreground">Manage your clients and SEO deliverables.</p>
                </div>
                <div className="flex items-center gap-3 flex-wrap justify-end">
                    {/* My Clients toggle */}
                    <button
                        aria-pressed={myClientsOnly}
                        onClick={() => setMyClientsPreference(!myClientsOnly)}
                        className={cn(
                            "flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-lg border transition-all",
                            myClientsOnly
                                ? "bg-primary/10 text-primary border-primary/30"
                                : "bg-muted/50 text-muted-foreground border-border/50 hover:text-foreground"
                        )}
                    >
                        <User className="h-4 w-4" />
                        <span className="hidden sm:inline">{myClientsOnly ? 'My Clients' : 'All Clients'}</span>
                    </button>

                    <div className="flex items-center gap-1 bg-muted/50 p-1 rounded-lg border border-border/50">
                        <button
                            aria-label="List" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}
                            className={cn(
                                "flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-md transition-all",
                                viewMode === 'list' ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <LayoutList className="h-4 w-4" />
                            <span className="hidden sm:inline">List</span>
                        </button>
                        <button
                            aria-label="Planning" aria-pressed={viewMode === 'planning'} onClick={() => setViewMode('planning')}
                            className={cn(
                                "flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-md transition-all",
                                viewMode === 'planning' ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <CalendarRange className="h-4 w-4" />
                            <span className="hidden sm:inline">Planning</span>
                        </button>
                    </div>

                    {isOwner && (
                        <button
                            onClick={() => setIsAddModalOpen(true)}
                            className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 w-full sm:w-auto justify-center"
                        >
                            <Plus className="h-4 w-4" />
                            Add Client
                        </button>
                    )}
                </div>
            </div>

            {/* Filters and Search Bar */}
            <div className="flex flex-col sm:flex-row gap-4 items-center justify-between bg-card p-4 rounded-xl border border-border/50">
                <div className="relative w-full sm:w-96">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <input
                        type="text"
                        aria-label="Search clients" placeholder="Search clients..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-9 pr-4 py-2 rounded-md bg-background border border-border focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm"
                    />
                    {searchQuery && (
                        <button
                            aria-label="Clear search" onClick={() => setSearchQuery('')}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                            <X className="h-3 w-3" />
                        </button>
                    )}
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto pb-2 sm:pb-0">
                    <div className="relative">
                        <select
                            value={statusFilter}
                            aria-label="Client status"
                            onChange={(e) => setStatusFilter(e.target.value as ClientStatusFilter)}
                            className="appearance-none pl-9 pr-8 py-2 rounded-md bg-muted/50 hover:bg-muted text-sm font-medium transition-colors cursor-pointer border-none focus:ring-2 focus:ring-primary/50"
                        >
                            <option value="Current">Active &amp; onboarding</option>
                            <option value="Active">Active</option>
                            <option value="All">All Statuses</option>
                            <option value="Onboarding">Onboarding</option>
                            <option value="Paused">Paused</option>
                            <option value="Cancelled">Cancelled (Archived)</option>
                        </select>
                        <Filter className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                    </div>

                    <div className="relative">
                        <select
                            value={managerFilter}
                            onChange={(e) => setManagerFilter(e.target.value)}
                            className="appearance-none pl-9 pr-8 py-2 rounded-md bg-muted/50 hover:bg-muted text-sm font-medium transition-colors cursor-pointer border-none focus:ring-2 focus:ring-primary/50"
                        >
                            <option value="All">All Managers</option>
                            {managers.map(manager => (
                                <option key={manager.value} value={manager.value}>{manager.label}</option>
                            ))}
                        </select>
                        <Filter className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                    </div>
                </div>
            </div>

            {/* Main Table */}
            <div className="flex-1">
                {viewMode === 'list' ? (
                    pilot ? <ClientDirectory key={organizationId} clients={filteredClients} summaries={overviewByClient}
                        fullTable={table} retry={fetchClients} reset={() => {
                            setManagerFilter('All');
                            setStatusFilter('All');
                            setMyClientsPreference(false);
                            setSearchQuery('');
                        }} /> : table
                ) : (
                    <PlanningTable clients={filteredClients} plans={plans} />
                )}
                <div className="mt-4 text-sm text-muted-foreground text-center">
                    {pilot && viewMode === 'list' ? 'Workspace filters match' : 'Showing'} {filteredClients.length} of {clients.length} clients
                </div>
            </div>

        </div>}
            <AddClientModal
                isOpen={isAddModalOpen}
                onClose={() => setIsAddModalOpen(false)}
                onSuccess={handleClientCreated}
                onImportFromBasecamp={(clientId, orgId) => setBcImportTarget({ clientId, orgId })}
            />

            {bcImportTarget && organization && bcImportTarget.orgId === organization.id && (
                <BasecampImportModal
                    key={`${organization.id}:${bcImportTarget.clientId}`}
                    isOpen={true}
                    onClose={() => setBcImportTarget(null)}
                    onSuccess={() => { setBcImportTarget(null); }}
                    clientId={bcImportTarget.clientId}
                    organizationId={bcImportTarget.orgId}
                />
            )}

            <CSVImportModal
                isOpen={isImportModalOpen}
                onClose={() => setIsImportModalOpen(false)}
                onSuccess={fetchClients}
            />
        </>
    );
}
