'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, FileText, Loader2 } from 'lucide-react';
import { useOrganization } from '@/components/providers/organization-provider';
import { useClients } from '@/lib/hooks/use-clients';
import { TemplateGallery, CustomTemplate } from '@/components/reports/TemplateGallery';
import { TemplatesTab } from '@/components/reports/TemplatesTab';
import { ReportsTable } from '@/components/reports/ReportsTable';
import { reportsNavHref } from '@/lib/reports/close-nav';
import { STOCK_TEMPLATES } from '@/lib/reports/reportTemplates';
import { cn } from '@/lib/utils';
import { searchReportingEnabled } from '@/lib/search-reporting/flag';
import { POSITION_TRACKING_PATH } from '@/lib/reports/position-tracking';

type PageTab = 'reports' | 'templates';

const currentMonth = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};

export function ReportsIndex() {
    const { organization } = useOrganization();
    const { clients } = useClients({ statuses: ['Active'] });
    const [tab, setTab] = useState<PageTab>('reports');
    const [reports, setReports] = useState<any[]>([]);
    const [creatingReport, setCreatingReport] = useState(false);
    const [customTemplates, setCustomTemplates] = useState<CustomTemplate[]>([]);
    const router = useRouter();

    useEffect(() => {
        if (!organization) return;
        fetch(`/api/reports?orgId=${organization.id}`)
            .then(r => r.json())
            .then(d => setReports(d.reports ?? []))
            .catch(() => setReports([]));
    }, [organization?.id]);

    useEffect(() => {
        if (!organization) return;
        fetch(`/api/report-templates?orgId=${organization.id}`)
            .then(r => r.json())
            .then(d => setCustomTemplates(d.templates ?? []))
            .catch(() => setCustomTemplates([]));
    }, [organization?.id]);

    async function buildReport(blocks: { type: string; props?: Record<string, any> }[]) {
        if (!organization) return;
        setCreatingReport(true);
        try {
            // No client pre-selected — the report starts blank and stays that
            // way until one is picked in the builder's Settings tab.
            const res = await fetch('/api/reports', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    orgId: organization.id,
                    month: currentMonth(),
                    blocks,
                }),
            });
            const data = await res.json();
            if (res.ok && data.report?.id) {
                router.push(`/reports/${data.report.id}`);
            } else {
                setCreatingReport(false);
            }
        } catch {
            setCreatingReport(false);
        }
    }

    async function deleteReport(id: string) {
        await fetch(`/api/reports/${id}`, { method: 'DELETE' });
        setReports(prev => prev.filter(r => r.id !== id));
    }

    async function deleteTemplate(id: string) {
        await fetch(`/api/report-templates?id=${id}`, { method: 'DELETE' });
        setCustomTemplates(prev => prev.filter(t => t.id !== id));
    }

    const clientNames = Object.fromEntries(clients.map(c => [c.id, c.clientName]));

    return (
        <div data-ops-page="reports" className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h2 className="text-3xl font-bold tracking-tight neon-gradient-text">Report Builder</h2>
                    <p className="text-muted-foreground mt-1">Build branded client reports from a template or from scratch.</p>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm text-primary">
                        {searchReportingEnabled() && <Link href={reportsNavHref()} className="hover:underline">Month close</Link>}
                        <Link href={POSITION_TRACKING_PATH} className="hover:underline">Position Tracking Report</Link>
                    </div>
                </div>
                <button
                    onClick={() => buildReport(STOCK_TEMPLATES[0].build())}
                    disabled={creatingReport}
                    className="flex items-center gap-2 text-sm bg-primary text-primary-foreground rounded-lg px-4 py-2.5 hover:bg-primary/90 transition-colors disabled:opacity-50 shadow-lg shadow-primary/20"
                >
                    {creatingReport ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    {creatingReport ? 'Creating…' : 'Create Report'}
                </button>
            </div>

            {/* Tabs */}
            <div data-ops-tabs="" className="border-b border-border flex gap-1">
                {([['reports', 'Reports'], ['templates', 'Templates']] as [PageTab, string][]).map(([key, label]) => (
                    <button aria-pressed={tab === key} key={key} onClick={() => setTab(key)}
                        className={cn(
                            'px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors',
                            tab === key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                        )}>
                        {label}
                    </button>
                ))}
            </div>

            {tab === 'reports' && (
                <div className="space-y-8">
                    <TemplateGallery
                        creating={creatingReport}
                        onPick={buildReport}
                        customTemplates={customTemplates}
                        onDeleteCustom={deleteTemplate}
                    />

                    {/* Saved reports */}
                    <div className="space-y-3">
                        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-2">
                            <FileText className="h-4 w-4" /> Saved Reports
                        </h3>
                        <ReportsTable reports={reports} clientNames={clientNames} onDelete={deleteReport} />
                    </div>
                </div>
            )}

            {tab === 'templates' && (
                <TemplatesTab customTemplates={customTemplates} onDeleteCustom={deleteTemplate} />
            )}
        </div>
    );
}
