'use client';

import { useEffect, useState } from 'react';
import { OverviewCommand, type OverviewItem } from '@/components/seo-plan/OverviewCommand';
import { monthKey } from '@/lib/marketing-plan-execution';
import { onboardingProgress, taskDateCounts } from '@/lib/seo-plan/overview';
import { loadClientTasks, loadMarketingPlan } from '@/lib/seo-plan/prefetch';
import type { MarketingPlanItem, Task } from '@/lib/types';

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; items: MarketingPlanItem[]; tasks: Task[] };

function overviewOnboarding(load: { items: MarketingPlanItem[] }): {
    done: number;
    total: number;
    items: OverviewItem[];
} {
    const progress = onboardingProgress(load.items);
    return {
        done: progress.done,
        total: progress.total,
        items: progress.items.map(item => ({
            id: item.id,
            taskId: item.taskId,
            title: item.title,
            done: item.status === 'done',
        })),
    };
}

export function PlanOverviewPanel({
    clientId,
    domain,
    hoursLabel,
    onOpenPlan,
    onOpenTasks,
}: {
    clientId: string;
    domain?: string | null;
    hoursLabel: string;
    onOpenPlan: () => void;
    onOpenTasks: () => void;
}) {
    const [load, setLoad] = useState<Load>({ status: 'loading' });
    const month = monthKey();

    useEffect(() => {
        let cancelled = false;
        setLoad({ status: 'loading' });
        Promise.all([
            loadMarketingPlan(clientId),
            loadClientTasks(clientId),
        ]).then(([plan, tasks]) => {
            if (cancelled) return;
            setLoad({ status: 'ready', items: plan?.items ?? [], tasks });
        }).catch(() => {
            if (!cancelled) setLoad({ status: 'failed' });
        });
        return () => { cancelled = true; };
    }, [clientId]);

    const monthLabel = new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const progress = load.status === 'ready' ? overviewOnboarding(load) : null;
    const counts = load.status === 'ready' ? taskDateCounts(load.tasks, month) : null;
    const due = load.status === 'ready'
        ? load.tasks.filter(task => task.status !== 'done' && task.dueDate?.slice(0, 7) === month)
        : [];

    return (
        <OverviewCommand
            domain={domain}
            hoursLabel={hoursLabel}
            monthLabel={monthLabel}
            onOpenPlan={onOpenPlan}
            onOpenTasks={onOpenTasks}
            onboarding={load.status === 'ready' ? {
                status: 'ready',
                done: progress?.done ?? 0,
                total: progress?.total ?? 0,
                items: progress?.items ?? [],
            } : { status: load.status }}
            tasks={load.status === 'ready' ? {
                status: 'ready',
                due: due.map(task => ({ id: task.id, title: task.title, done: false })),
                needDate: counts?.needDate ?? 0,
            } : { status: load.status }}
        />
    );
}
