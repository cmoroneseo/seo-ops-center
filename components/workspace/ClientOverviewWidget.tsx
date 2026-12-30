'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, ClipboardList, Clock, FileText, HeartPulse, Target } from 'lucide-react';
import type { ClientProject } from '@/lib/types';
import { cn } from '@/lib/utils';
import { getClientOverview } from '@/lib/supabase/client-overview';
import type { ClientOverview, NextBestAction } from '@/lib/supabase/client-overview';
import { severityBadgeClass } from '@/components/deliverables/deliverable-ui';
import { formatPromisedTotal } from '@/lib/deliverables/fulfillment-cells';

interface ClientOverviewWidgetProps {
    client: ClientProject;
    organizationId: string;
}

function formatHours(value: number): string {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function actionBadgeClass(priority: NextBestAction['priority']): string {
    switch (priority) {
        case 'critical': return 'text-red-500 bg-red-500/10 border-red-500/20';
        case 'high': return 'text-orange-500 bg-orange-500/10 border-orange-500/20';
        case 'medium': return 'text-yellow-500 bg-yellow-500/10 border-yellow-500/20';
        default: return 'text-green-500 bg-green-500/10 border-green-500/20';
    }
}

function OverviewCard({
    icon,
    label,
    value,
    detail,
    badge,
    className,
}: {
    icon: ReactNode;
    label: string;
    value: ReactNode;
    detail?: ReactNode;
    badge?: ReactNode;
    className?: string;
}) {
    return (
        <div className={cn('rounded-xl border border-border bg-card p-4', className)}>
            <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        {icon}
                        <span>{label}</span>
                    </div>
                    <div className="text-2xl font-bold">{value}</div>
                </div>
                {badge}
            </div>
            {detail && <div className="mt-3 text-xs text-muted-foreground">{detail}</div>}
        </div>
    );
}

export function ClientOverviewWidget({ client, organizationId }: ClientOverviewWidgetProps) {
    const enabled = process.env.NEXT_PUBLIC_WORKSPACE_OVERVIEW === 'true';
    const [overview, setOverview] = useState<ClientOverview | null>(null);
    const [loading, setLoading] = useState(enabled);
    const [loadError, setLoadError] = useState(false);

    useEffect(() => {
        if (!enabled || !organizationId) return;
        let active = true;
        setLoading(true); setLoadError(false);
        getClientOverview(client, organizationId)
            .then((data) => {
                if (active) setOverview(data);
            })
            .catch(() => { if (active) setLoadError(true); })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [client, enabled, organizationId]);

    if (!enabled) return null;

    if (loading) {
        return (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {Array.from({ length: 6 }).map((_, index) => (
                    <div key={index} className="h-32 rounded-xl border border-border bg-card animate-pulse" />
                ))}
            </div>
        );
    }

    if (loadError) return <p role="alert" className="text-sm text-destructive">Client overview could not be loaded. Refresh to retry.</p>;
    if (!overview) return null;

    const primaryAction = overview.nextBestActions[0];
    const healthSeverity = overview.healthScore >= 85 ? 'ok' : overview.healthScore >= 70 ? 'warn' : 'critical';
    const deliverablesPlan = client.setupScope?.mode === 'deliverables';
    const promisedLabel = formatPromisedTotal(overview.deliverables.cells);

    return (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <OverviewCard
                icon={<HeartPulse className="h-4 w-4 text-primary" />}
                label="Health Score"
                value={`${overview.healthScore}`}
                badge={(
                    <span className={cn('px-2 py-0.5 rounded text-xs font-medium border', severityBadgeClass(healthSeverity))}>
                        {healthSeverity === 'ok' ? 'Healthy' : healthSeverity === 'warn' ? 'Watch' : 'Critical'}
                    </span>
                )}
                detail="Based on deliverables, hours, blocked tasks, and plan readiness."
            />
            {deliverablesPlan ? (
                <OverviewCard icon={<FileText className="h-4 w-4 text-primary" />} label="Service scope" value="Deliverables" />
            ) : <OverviewCard
                icon={<Clock className="h-4 w-4 text-primary" />}
                label="Hours This Month"
                value={<>{formatHours(overview.hours.logged)} <span className="text-sm font-medium text-muted-foreground">{overview.hours.budget > 0 ? `/ ${formatHours(overview.hours.budget)} hrs` : 'hrs logged'}</span></>}
                badge={(
                    <span className={cn('px-2 py-0.5 rounded text-xs font-medium border', severityBadgeClass(overview.hours.status.severity))}>
                        {overview.hours.status.status}
                    </span>
                )}
                detail={overview.hours.status.reason}
            />}
            <OverviewCard
                icon={<ClipboardList className="h-4 w-4 text-primary" />}
                label="Open Tasks"
                value={overview.tasks.open}
                badge={overview.tasks.blocked > 0 && (
                    <span className="px-2 py-0.5 rounded text-xs font-medium border text-red-500 bg-red-500/10 border-red-500/20">
                        {overview.tasks.blocked} blocked
                    </span>
                )}
                detail={overview.tasks.blocked > 0 ? 'Blocked work needs manager attention.' : 'No blocked tasks.'}
            />
            {!deliverablesPlan && <OverviewCard
                icon={<FileText className="h-4 w-4 text-primary" />}
                label="Deliverables"
                value={<>{overview.deliverables.delivered}<span className="text-sm font-medium text-muted-foreground"> / {promisedLabel}</span></>}
                badge={(() => {
                    const { overdue, atRisk, delivered, promised } = overview.deliverables;
                    if (promisedLabel === '—') {
                        return (
                            <span className="px-2 py-0.5 rounded text-xs font-medium border text-muted-foreground bg-muted border-border">
                                Not configured
                            </span>
                        );
                    }
                    if (overdue > 0) {
                        return (
                            <span className={cn('px-2 py-0.5 rounded text-xs font-medium border', severityBadgeClass('critical'))}>
                                {overdue} overdue
                            </span>
                        );
                    }
                    if (atRisk > 0) {
                        return (
                            <span className={cn('px-2 py-0.5 rounded text-xs font-medium border', severityBadgeClass('warn'))}>
                                At risk
                            </span>
                        );
                    }
                    if (delivered >= promised && promised > 0) {
                        return (
                            <span className={cn('px-2 py-0.5 rounded text-xs font-medium border', severityBadgeClass('ok'))}>
                                Fulfilled
                            </span>
                        );
                    }
                    return (
                        <span className={cn('px-2 py-0.5 rounded text-xs font-medium border', severityBadgeClass('ok'))}>
                            On pace
                        </span>
                    );
                })()}
                detail={(() => {
                    const { delivered, inProgress, atRisk, cells } = overview.deliverables;
                    if (promisedLabel === '—') return 'Delivered work has no monthly promise configured.';
                    const behindCells = cells.filter((c) => c.status.severity === 'critical' || c.status.severity === 'warn');
                    if (behindCells.length > 0) {
                        const typeLabels = behindCells.map((c) => c.type.replace(/_/g, ' ')).join(', ');
                        return `${delivered}/${promisedLabel} delivered — ${typeLabels} at risk`;
                    }
                    return `${inProgress} in production, ${atRisk} at risk groups.`;
                })()}
            />}
            <OverviewCard
                icon={<Target className="h-4 w-4 text-primary" />}
                label="SEO Plan"
                value={overview.campaignPlan.exists ? 'Ready' : 'Missing'}
                badge={overview.campaignPlan.exists ? (
                    <CheckCircle2 className="h-5 w-5 text-green-500" />
                ) : (
                    <AlertCircle className="h-5 w-5 text-yellow-500" />
                )}
                detail={overview.campaignPlan.title ?? 'No active plan found.'}
            />
            <OverviewCard
                icon={<AlertCircle className="h-4 w-4 text-primary" />}
                label="Next Best Action"
                value={<span className="text-lg">{primaryAction.label}</span>}
                badge={(
                    <span className={cn('px-2 py-0.5 rounded text-xs font-medium border capitalize', actionBadgeClass(primaryAction.priority))}>
                        {primaryAction.priority}
                    </span>
                )}
                detail={primaryAction.detail}
            />
        </div>
    );
}
