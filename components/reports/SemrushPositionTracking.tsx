'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalendarDays, CircleAlert, Link2, LockKeyhole, MapPin, Search, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { SEMRUSH_MAX_LOCATIONS, semrushPositionCsv, type SemrushPositionResponse } from '@/lib/reports/position-tracking-semrush';
import { ptToday } from '@/lib/sync/months';
import { snapRange, type RangePreset } from '@/lib/reports/position-tracking-semrush-range';
import { buildSemrushReport } from '@/lib/reports/position-tracking-semrush-summary';
import { checkRangeLabel, rankingsPrintTitle, type CheckRange } from '@/lib/reports/position-tracking-semrush-ui';
import { ReportToolbar } from './semrush/ReportToolbar';
import { SemrushReportView } from './semrush/SemrushReportView';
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

const preparedFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });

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

export function SemrushPositionTracking({ organizationId, clientId, clientName, site, viewer, download }: {
    organizationId: string; clientId: string; clientName: string; site?: string; viewer: boolean;
    download: (csv: string, name: string) => void;
}) {
    const [today] = useState(() => ptToday(new Date()));
    const [selection, setSelection] = useState<string[]>();
    const [preset, setPreset] = useState<RangePreset>('last_month');
    const [custom, setCustom] = useState<CheckRange | null>(null);

    const scope = useMemo(() => ({ team: organizationId, client: clientId }), [organizationId, clientId]);
    const campaignsRequest = useMemo<RequestBody | null>(() => viewer ? null : { ...scope, action: 'campaigns' }, [scope, viewer]);
    const campaignsResult = useSemrushRequest(campaignsRequest);
    const campaigns = campaignsResult.output?.state === 'campaigns' ? campaignsResult.output.campaigns : undefined;
    const selectedIds = useMemo(() => selection ?? campaigns?.map(campaign => campaign.id) ?? [], [campaigns, selection]);
    const validSelection = !viewer && selectedIds.length > 0 && selectedIds.length <= SEMRUSH_MAX_LOCATIONS;
    const datesRequest = useMemo<RequestBody | null>(() => validSelection ? { ...scope, action: 'dates', campaignIds: selectedIds } : null,
        [scope, selectedIds, validSelection]);
    const datesResult = useSemrushRequest(datesRequest);
    const dates = datesResult.output?.state === 'dates' ? datesResult.output.dates : undefined;
    const customAvailable = custom && dates?.includes(custom.currentDate) && dates.includes(custom.priorDate);
    const range = preset === 'custom' && customAvailable ? custom
        : dates ? snapRange(dates, preset === 'custom' ? 'last_month' : preset, today) : null;
    const priorDate = range?.priorDate;
    const currentDate = range?.currentDate;
    const positionsRequest = useMemo<RequestBody | null>(() => priorDate && currentDate
        ? { ...scope, action: 'positions', campaignIds: selectedIds, priorDate, currentDate } : null,
        [scope, selectedIds, priorDate, currentDate]);
    const positionsResult = useSemrushRequest(positionsRequest);
    const responses = [campaignsResult, datesResult, positionsResult];
    const error = responses.find(({ output }) => output?.state === 'error')?.output;
    const notConfigured = responses.some(({ output }) => output?.state === 'not_configured');
    const result = positionsResult.output?.state === 'positions' ? positionsResult.output : null;
    const report = useMemo(() => result ? buildSemrushReport({
        ...result, clientName, site: site || result.locations.find(location => location.campaign.trackedTarget)?.campaign.trackedTarget || '',
    }) : null, [result, clientName, site]);

    if (viewer) return <EmptyState icon={LockKeyhole} title="Only staff can load Semrush rankings." hint="Ask a staff member to download the report for you." />;
    if (notConfigured) return (
        <EmptyState icon={Link2} title="Semrush isn’t connected for this client." hint={
            <>An admin can link it in the client’s <Link href={`/workspace/${clientId}?tab=integrations`} className="text-primary underline">integration settings</Link>.</>
        } />
    );

    const canDownload = result && report && report.overall.keywords > 0;
    return (
        <section aria-label="Semrush Position Tracking" className="min-w-0 space-y-5">
            <ReportToolbar campaigns={campaigns ?? []} selectedIds={selectedIds} dates={dates ?? []} preset={preset} range={range}
                onLocationsChange={setSelection}
                onPresetChange={next => {
                    if (next === 'custom') setCustom(range);
                    setPreset(next);
                }}
                onRangeChange={setCustom}
                onSpreadsheet={canDownload ? () => download(
                    semrushPositionCsv(result.locations, clientName, result.priorDate, result.currentDate), report.fileName + '.csv',
                ) : undefined}
                onPdf={canDownload ? () => printReport(rankingsPrintTitle(clientName, result.priorDate, result.currentDate)) : undefined} />
            {responses.some(response => response.loading) ? <ReportSkeleton />
                : error?.state === 'error' ? <EmptyState icon={CircleAlert} title="Could not load Semrush rankings." hint={error.message} alert />
                : campaigns?.length === 0 ? <EmptyState icon={MapPin} title="No tracking locations yet." hint="Add a location to the linked Semrush project." />
                : !selectedIds.length ? <EmptyState icon={MapPin} title="Choose at least one location." hint="Select the locations you want to compare." />
                : selectedIds.length > SEMRUSH_MAX_LOCATIONS ? <EmptyState icon={MapPin} title={`Choose up to ${SEMRUSH_MAX_LOCATIONS} locations.`} hint="Remove locations to load the report." />
                : dates && dates.length < 2 ? <EmptyState icon={CalendarDays} title="These locations need at least two saved checks in common." hint={selectedIds.length > 1 ? 'Try selecting fewer locations or check again later.' : 'Check again after Semrush saves more dates.'} />
                : result && report ? report.overall.keywords > 0
                    ? <SemrushReportView report={report} locations={result.locations} dateLabel={checkRangeLabel(result)} prepared={preparedFormat.format(new Date())} />
                    : <EmptyState icon={Search} title="No rankings for these checks." hint="Try a different date range or location." />
                : null}
        </section>
    );
}
