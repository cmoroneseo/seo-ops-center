'use client';

import {useSearchParams} from 'next/navigation';
import { SearchView } from '@/components/approved/SearchView';
import { useClients } from '@/lib/hooks/use-clients';
import { ExperienceContext } from '@/components/dashboard/ExperienceContext';
import { AgencyOverview } from '@/components/dashboard/AgencyOverview';
import { useContext, useState, useEffect } from 'react';
import { GlobalTaskProgress, GlobalNeedsAttention, AgencyQuickStats, GlobalUpcomingTasks, GlobalDeliverablesStats, MyTimeWidget } from '@/components/dashboard/AgencyWidgets';
import { useOrganization } from '@/components/providers/organization-provider';
import { getGreetingName } from '@/lib/dashboard/greeting-name';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { getDeliverables } from '@/lib/supabase/deliverables';
import { getOrganizationMembers } from '@/lib/supabase/organizations';
import { getTasks } from '@/lib/supabase/tasks';
import { Deliverable, Task } from '@/lib/types';

export default function DashboardPage() {
    const priorities=useSearchParams().get("view")==="priorities";
    const {clients}=useClients();
    const pilot = useContext(ExperienceContext);
    const [attempt, retry] = useState(0);
    const [failed, setFailed] = useState<string>();
    const { organization } = useOrganization();
    const firstName = getGreetingName(useCurrentMember());
    const organizationId = organization?.id;
    const [tasks, setTasks] = useState<Task[] | null>(null);
    const [teamMemberCount, setTeamMemberCount] = useState(0);
    const [loadedOrganizationId, setLoadedOrganizationId] = useState<string | null>(null);
    const [deliverables, setDeliverables] = useState<Deliverable[] | null>(null);

    useEffect(() => {
        if (!organizationId) return;
        let cancelled = false;
        setFailed(undefined);
        setTasks(null);
        setDeliverables(null);
        Promise.all([
            getDeliverables(organizationId, {throwOnError: pilot}),
            getTasks(organizationId, {throwOnError: pilot}),
            getOrganizationMembers(organizationId).catch(() => []),
        ]).then(([nextDeliverables, nextTasks, members]) => {
            if (cancelled) return;
            setDeliverables(nextDeliverables);
            setTasks(nextTasks);
            setTeamMemberCount(members.length);
            setLoadedOrganizationId(organizationId);
        }).catch(() => {
            if (!cancelled) setFailed(organizationId);
        });
        return () => { cancelled = true; };
    }, [organizationId, attempt, pilot]);

    if (failed && failed === organizationId) {
        return <div role="alert" className="rounded-xl border border-border bg-card p-6">
            <p>We couldn’t load your dashboard.</p>
            <button className="mt-3 underline" onClick={() => retry(n => n + 1)}>Try again</button>
        </div>;
    }

    if (!organization || loadedOrganizationId !== organization.id || tasks == null || deliverables == null) {
        return <DashboardHomeSkeleton />;
    }

    if (pilot) {
        return <><SearchView clients={clients} tasks={tasks} />
        {!priorities&&<details className="mx-auto max-w-7xl"><summary className="cursor-pointer text-sm font-medium">Workload, deliverables and time</summary>
        <AgencyOverview tasks={tasks} deliverables={deliverables} firstName={firstName}
            members={teamMemberCount} upcoming={<GlobalUpcomingTasks tasks={tasks} />} time={<MyTimeWidget />} /></details>}</>;
    }

    return (
        <div className="h-full flex flex-col space-y-8 p-8 overflow-y-auto w-full max-w-7xl mx-auto custom-scrollbar">
            <div className="flex items-center justify-between shrink-0">
                <div>
                    <h2 className="text-4xl font-black tracking-tight text-foreground underline decoration-red-600 decoration-4 underline-offset-8 mb-2">Dashboard</h2>
                    <p className="text-muted-foreground font-medium italic">
                        {firstName ? `Welcome back, ${firstName}.` : 'Welcome back.'}
                    </p>
                </div>
            </div>

            {/* Top Widgets Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 shrink-0">
                <GlobalTaskProgress tasks={tasks} />
                <GlobalDeliverablesStats deliverables={deliverables} tasks={[]} />
                <GlobalNeedsAttention tasks={tasks} />
                <AgencyQuickStats tasks={tasks} teamMemberCount={teamMemberCount} />
            </div>

            {/* Bottom Row: Upcoming Tasks + My Time */}
            <div className="flex-1 min-h-[400px] grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2">
                    <GlobalUpcomingTasks tasks={tasks} />
                </div>
                <div>
                    <MyTimeWidget />
                </div>
            </div>
        </div>
    );
}

function DashboardHomeSkeleton() {
    return (
        <div className="flex h-full w-full max-w-7xl flex-col space-y-8 overflow-y-auto p-8" role="status" aria-busy="true">
            <span className="sr-only">Loading dashboard</span>
            <div className="space-y-2">
                <div className="h-10 w-56 animate-pulse rounded bg-muted" />
                <div className="h-4 w-72 animate-pulse rounded bg-muted" />
            </div>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
                {Array.from({ length: 4 }, (_, index) => (
                    <div key={index} className="h-48 animate-pulse rounded-xl border border-border bg-card" />
                ))}
            </div>
            <div className="grid min-h-[400px] grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="h-80 animate-pulse rounded-xl border border-border bg-card lg:col-span-2" />
                <div className="h-80 animate-pulse rounded-xl border border-border bg-card" />
            </div>
        </div>
    );
}
