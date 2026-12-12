'use client';

import { useState, useEffect, useContext } from 'react';
import Link from 'next/link';
import { ExperienceContext } from '@/components/dashboard/ExperienceContext';
import { useRouter, useSearchParams } from 'next/navigation';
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
    const preview = useContext(ExperienceContext);
    const params = useSearchParams();
    const clientId = preview ? params.get('client') : null;
    const { clients, isLoading } = useClients({ statuses: ['Active'] });
    const client = clients.find(c => c.id === clientId && c.organizationId === organization?.id);
    const [attempt, retry] = useState(0);
    const [problem, setProblem] = useState('');
    const [loading, setLoading] = useState(true);
    const [reportsUnavailable, setReportsUnavailable] = useState(false);
    const scope = organization?.id + '/' + (clientId ?? '');
    const [loadedScope, setLoadedScope] = useState('');
    const [tab, setTab] = useState<PageTab>('reports');
    const [reports, setReports] = useState<any[]>([]);
    const [creatingReport, setCreatingReport] = useState(false);
    const [customTemplates, setCustomTemplates] = useState<CustomTemplate[]>([]);
    const router = useRouter();
    const blocked = creatingReport || !organization || (!!clientId && !client);

    useEffect(() => {
        if (!organization) return;
        const controller = new AbortController();
        setLoading(true);
        setProblem('');
        setLoadedScope('');
        setReports([]);
        setCustomTemplates([]);
        const query = new URLSearchParams({ orgId: organization.id });
        async function read(url: string) {
            const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
            if (!response.ok) throw Error();
            return response.json();
        }
        const templates = read('/api/report-templates?' + query);
        if (clientId) query.set('clientId', clientId);
        Promise.allSettled([read('/api/reports?' + query), templates])
            .then(([data, library]) => {
                if (controller.signal.aborted) return;
                setLoadedScope(scope);
                setReportsUnavailable(data.status === 'rejected');
                if (data.status === 'fulfilled') setReports(data.value.reports ?? []);
                if (library.status === 'fulfilled') setCustomTemplates(library.value.templates ?? []);
                if (data.status === 'rejected' || library.status === 'rejected') {
                    setProblem(data.status === 'fulfilled' ? 'Unable to load saved templates.'
                        : library.status === 'fulfilled' ? 'Unable to load saved reports.'
                        : 'Unable to load reports and templates.');
                }
                setLoading(false);
            });
        return () => controller.abort();
    }, [organization?.id, clientId, scope, attempt]);

    async function buildReport(blocks: { type: string; props?: Record<string, any> }[]) {
        if (blocked || !organization) return;
        setProblem('');
        setCreatingReport(true);
        try {
            const res = await fetch('/api/reports', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    orgId: organization.id,
                    month: currentMonth(),
                    clientId: client?.id,
                    clientName: client?.clientName,
                    blocks,
                }),
            });
            const data = await res.json();
            if (res.ok && data.report?.id) {
                router.push(`/reports/${data.report.id}`);
            } else throw Error();
        } catch {
            setProblem('Could not confirm report creation. Refresh the list before trying again.');
            setCreatingReport(false);
        }
    }

    async function deleteReport(id: string) {
        try {
            const result = await fetch(`/api/reports/${id}`, { method: 'DELETE' });
            if (!result.ok) throw Error();
        } catch {
            setProblem('Could not confirm report deletion. Refresh the list to check.');
            return;
        }
        setReports(prev => prev.filter(r => r.id !== id));
    }

    async function deleteTemplate(id: string) {
        try {
            const result = await fetch(`/api/report-templates?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
            if (!result.ok) throw Error();
        } catch {
            setProblem('Could not confirm template deletion. Refresh the list to check.');
            return;
        }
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
                    disabled={blocked}
                    className="flex items-center gap-2 text-sm bg-primary text-primary-foreground rounded-lg px-4 py-2.5 hover:bg-primary/90 transition-colors disabled:opacity-50 shadow-lg shadow-primary/20"
                >
                    {creatingReport ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    {creatingReport ? 'Creating…' : 'Create Report'}
                </button>
            </div>

            {clientId && (
                <div className="workspaceNotice">
                    {client ? (
                        <Link href={'/workspace/' + encodeURIComponent(client.id) + '?tab=overview&studio=reports'}>
                            ← {client.clientName} · Client reports
                        </Link>
                    ) : <span>{isLoading ? 'Loading client…' : 'This client is unavailable for new reports.'}</span>}
                    <Link href="/reports?builder=1">All reports</Link>
                </div>
            )}
            {problem && <div className="workspaceNotice" role="alert">
                {problem}
                <button onClick={() => retry(n => n + 1)}>Refresh</button>
            </div>}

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

            {loading ? <p role="status">Loading reports…</p> : loadedScope === scope && tab === 'reports' && (
                <div className="space-y-8">
                    <TemplateGallery
                        creating={blocked}
                        onPick={buildReport}
                        customTemplates={customTemplates}
                        onDeleteCustom={deleteTemplate}
                    />

                    {/* Saved reports */}
                    <div className="space-y-3">
                        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-2">
                            <FileText className="h-4 w-4" /> Saved Reports
                        </h3>
                        {!reportsUnavailable && <ReportsTable reports={reports} clientNames={clientNames} onDelete={deleteReport} />}
                    </div>
                </div>
            )}

            {!loading && loadedScope === scope && tab === 'templates' && (
                <TemplatesTab customTemplates={customTemplates} onDeleteCustom={deleteTemplate} />
            )}
        </div>
    );
}
