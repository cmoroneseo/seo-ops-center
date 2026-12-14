'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalendarDays, CircleAlert, Link2, LockKeyhole, MapPin, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { SEMRUSH_MAX_LOCATIONS, semrushPositionCsv, type SemrushPositionResponse } from '@/lib/reports/position-tracking-semrush';
import { ptToday } from '@/lib/sync/months';
import { snapRange, type RangePreset } from '@/lib/reports/position-tracking-semrush-range';
import { buildSemrushReport } from '@/lib/reports/position-tracking-semrush-summary';
import { generatedLabel, locationsForSelection, rankingsPrintTitle, type CheckRange } from '@/lib/reports/position-tracking-semrush-ui';
import { ReportToolbar } from './semrush/ReportToolbar';
import { RankingsReport } from './semrush/RankingsReport';
import { ReportSkeleton } from './semrush/ReportSkeleton';

type RequestBody = { action: 'campaigns' | 'dates' | 'positions'; team: string; client: string; campaignIds?: readonly string[] } & Partial<CheckRange>;
type Output = SemrushPositionResponse | { state: 'error'; message: string };

function useSemrushRequest(request: RequestBody | null) {
    const [settled, setSettled] = useState<{ request: RequestBody; output: Output }>();
    useEffect(() => {
        if (!request) return;
        const controller = new AbortController();
        const { signal } = controller;

        async function load() {
            let output: Output;
            try {
                const response = await fetch('/api/reports/position-tracking/semrush', {
                    method: 'POST', cache: 'no-store', signal,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(request),
                });
                const body = await response.json().catch(() => null);
                output = response.ok && body?.state ? body : {
                    state: 'error',
                    message: typeof body?.error === 'string' ? body.error : 'Try again in a moment.',
                };
            } catch {
                output = { state: 'error', message: 'Check your connection and try again.' };
            }
            if (!signal.aborted && request) setSettled({ request, output });
        }

        void load();
        return () => controller.abort();
    }, [request]);
    return {
        output: request && settled?.request === request ? settled.output : null,
        loading: request !== null && settled?.request !== request,
    };
}

function EmptyState({ icon: Icon, title, hint, alert }: { icon: LucideIcon; title: string; hint: ReactNode; alert?: boolean }) {
    return (
        <div role={alert ? 'alert' : undefined} className="rounded-xl border border-border bg-card px-4 py-8 text-center">
            <Icon className="mx-auto mb-2 size-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-semibold">{title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
        </div>
    );
}

function printReport(printTitle: string) {
    const title = document.title;
    const restore = () => {
        document.title = title;
        window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore, { once: true });
    document.title = printTitle;
    try {
        window.print();
    } catch (error) {
        restore();
        throw error;
    }
}

export function SemrushPositionTracking({ organizationId, clientId, clientName, site, viewer, download, review }: {
    organizationId: string; clientId: string; clientName: string; site?: string; viewer: boolean;
    download: (csv: string, name: string) => void;
    review?: (data: Extract<SemrushPositionResponse, { state: 'positions' }>) => ReactNode;
}) {
    const [today] = useState(() => ptToday(new Date()));
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [preset, setPreset] = useState<RangePreset>('last_month');
    const [custom, setCustom] = useState<CheckRange | null>(null);

    const scope = useMemo(() => ({ team: organizationId, client: clientId }), [organizationId, clientId]);
    const campaignsRequest = useMemo<RequestBody | null>(() => viewer ? null : { ...scope, action: 'campaigns' }, [scope, viewer]);
    const campaignsResult = useSemrushRequest(campaignsRequest);
    const campaigns = campaignsResult.output?.state === 'campaigns' ? campaignsResult.output.campaigns : undefined;
    const campaignIds = useMemo(() => campaigns?.slice(0, SEMRUSH_MAX_LOCATIONS).map(campaign => campaign.id) ?? [], [campaigns]);
    const validSelection = !viewer && campaignIds.length > 0;
    const datesRequest = useMemo<RequestBody | null>(() => validSelection ? { ...scope, action: 'dates', campaignIds } : null,
        [scope, campaignIds, validSelection]);
    const datesResult = useSemrushRequest(datesRequest);
    const dates = datesResult.output?.state === 'dates' ? datesResult.output.dates : undefined;
    const customAvailable = custom && dates?.includes(custom.currentDate) && dates.includes(custom.priorDate);
    const range = preset === 'custom' && customAvailable ? custom
        : dates ? snapRange(dates, preset === 'custom' ? 'last_month' : preset, today) : null;
    const priorDate = range?.priorDate;
    const currentDate = range?.currentDate;
    const positionsRequest = useMemo<RequestBody | null>(() => priorDate && currentDate
        ? { ...scope, action: 'positions', campaignIds, priorDate, currentDate } : null,
        [scope, campaignIds, priorDate, currentDate]);
    const positionsResult = useSemrushRequest(positionsRequest);
    const responses = [campaignsResult, datesResult, positionsResult];
    const error = responses.find(({ output }) => output?.state === 'error')?.output;
    const notConfigured = responses.some(({ output }) => output?.state === 'not_configured');
    const result = positionsResult.output?.state === 'positions' ? positionsResult.output : null;
    const visible = useMemo(() => result ? {
        ...result,
        locations: locationsForSelection(result.locations, selectedId),
    } : null, [result, selectedId]);
    const report = useMemo(() => visible ? buildSemrushReport({
        ...visible, clientName, site: site || visible.locations.find(location => location.campaign.trackedTarget)?.campaign.trackedTarget || '',
    }) : null, [visible, clientName, site]);

    if (viewer) return <EmptyState icon={LockKeyhole} title="Only staff can load keyword rankings." hint="Ask a staff member to download the report for you." />;
    if (notConfigured) return (
        <EmptyState icon={Link2} title="Keyword rankings aren’t connected for this client." hint={
            <>An admin can link it in the client’s <Link href={`/workspace/${clientId}?tab=integrations`} className="text-primary underline">integration settings</Link>.</>
        } />
    );

    const canDownload = result && report && report.sections.some(section => section.rows.length > 0);
    const controls = (
        <ReportToolbar campaigns={campaigns ?? []} selectedId={selectedId} dates={dates ?? []} preset={preset} range={range}
            site={report?.site || site} keywordCount={report?.sections.reduce((count, section) => count + section.rows.length, 0)}
            onLocationChange={setSelectedId}
            onPresetChange={next => {
                if (next === 'custom') setCustom(range);
                setPreset(next);
            }}
            onRangeChange={setCustom}
            onSpreadsheet={canDownload && visible ? () => download(
                semrushPositionCsv([...visible.locations], clientName, visible.priorDate, visible.currentDate), report.fileName + '.csv',
            ) : undefined}
            onPdf={canDownload && visible ? () => printReport(rankingsPrintTitle(clientName, visible.priorDate, visible.currentDate)) : undefined} />
    );
    const fallback = responses.some(response => response.loading) ? <ReportSkeleton />
        : error?.state === 'error' ? <EmptyState icon={CircleAlert} title="Could not load keyword rankings." hint={error.message} alert />
        : campaigns?.length === 0 ? <EmptyState icon={MapPin} title="No tracking locations yet." hint="Add a location in the linked project." />
        : dates && dates.length < 2 ? <EmptyState icon={CalendarDays} title="At least two saved checks are needed." hint={campaignIds.length > 1 ? 'Choose one location or check again later.' : 'Check again after more dates are available.'} />
        : null;
    return (
        <section aria-label="Keyword rankings" className="min-w-0">
            {visible && review?.({ ...visible, locations: [...visible.locations] })}
            <RankingsReport report={report} generated={generatedLabel(new Date())} controls={controls} fallback={fallback}
                truncatedIds={visible?.locations.filter(location => location.truncated).map(location => location.campaign.id)} />
        </section>
    );
}
