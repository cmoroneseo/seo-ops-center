'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { BarChart3, ChevronLeft, Download, Search } from 'lucide-react';
import { useOrganization } from '@/components/providers/organization-provider';
import { useClients } from '@/lib/hooks/use-clients';
import { reportsBuilderHref, reportsNavHref } from '@/lib/reports/close-nav';
import { AhrefsPositionTracking } from '@/components/reports/AhrefsPositionTracking';
import { SemrushPositionTracking } from '@/components/reports/SemrushPositionTracking';
import {
    isPositionTrackingRange,
    POSITION_TRACKING_METHOD,
    POSITION_TRACKING_RANGES,
    positionReportCsv,
    positionReportText,
    type PositionTrackingModel,
    type PositionTrackingRange,
    type PositionTrackingReport as Report,
    type PositionTrackingRow,
} from '@/lib/reports/position-tracking';

type FetchState = { state: 'loading' } | { state: 'error'; message: string } | Report;
type Sort = 'position' | 'gains' | 'drops' | 'keyword';

const number = new Intl.NumberFormat('en-US');
const dayLabel = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const control = 'min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm';

function formatDay(date: string) {
    return dayLabel.format(new Date(`${date}T00:00:00Z`));
}

function formatCount(count: number | null) {
    return count == null ? '—' : number.format(count);
}

function downloadCsv(csv: string, name: string) {
    const file = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function savedReportCsv(model: PositionTrackingModel, rows: PositionTrackingRow[], clientName: string) {
    const clientSlug = clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'client';
    downloadCsv(positionReportCsv(model, rows, clientName), `${clientSlug}-positions-${model.current.end}.csv`);
}

function rowsForTable(model: PositionTrackingModel, search: string, sort: Sort) {
    const query = search.trim().toLowerCase();
    const rows = model.rows.filter(row => !query || row.keyword.toLowerCase().includes(query) || row.bestUrl?.toLowerCase().includes(query));
    if (sort === 'position') return rows;
    return rows.sort((a, b) => {
        if (sort === 'keyword') return a.keyword.localeCompare(b.keyword);
        if (a.positionDelta == null) return b.positionDelta == null ? a.keyword.localeCompare(b.keyword) : 1;
        if (b.positionDelta == null) return -1;
        return (sort === 'gains' ? b.positionDelta - a.positionDelta : a.positionDelta - b.positionDelta)
            || a.keyword.localeCompare(b.keyword);
    });
}

function Stat({ label, value, detail }: { label: string; value: number | null; detail: string }) {
    return (
        <div className="rounded-xl border border-border bg-card p-4">
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="mt-2 text-2xl font-semibold tabular-nums">{formatCount(value)}</dd>
            <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
        </div>
    );
}

function Scorecard({ model }: { model: PositionTrackingModel }) {
    const { current, prior, comparable, queryLimitedDays, summary, distribution } = model;
    return (
        <>
            <section aria-label="Reporting dates and data coverage" className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
                {([['Current period', current], ['Comparison period', prior]] as const).map(([label, period]) => {
                    return <div key={label}>
                        <p className="text-xs font-medium text-muted-foreground">{label}</p>
                        <p className="mt-1 text-sm font-semibold">{formatDay(period.start)} to {formatDay(period.end)}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{period.finalDays} of {period.daysExpected} final days available</p>
                    </div>;
                })}
                {(!comparable || queryLimitedDays > 0) && (
                    <p className="border-t border-border pt-3 text-sm text-muted-foreground sm:col-span-2">
                        {!comparable && 'Movement is hidden because the periods are missing finalized days. '}
                        {queryLimitedDays > 0 && `Stored query data was capped on ${queryLimitedDays} final day${queryLimitedDays === 1 ? '' : 's'}. Missing terms are not counted as gained or lost. `}
                        Positions still reflect the final data received.
                    </p>
                )}
            </section>
            <dl aria-label="Position tracking summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Tracked keywords" value={summary.tracked} detail={`${summary.measured} measurable this period`} />
                <Stat label="Top 3" value={summary.top3} detail="Average position 1–3" />
                <Stat label="Top 10" value={summary.top10} detail="Includes top 3" />
                <Stat label="Improved" value={summary.improved} detail={summary.declined == null ? 'A comparison needs measurable data' : `${summary.declined} declined`} />
            </dl>
            {distribution && (
                <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="position-distribution-title">
                    <h2 id="position-distribution-title" className="text-sm font-semibold">Position distribution</h2>
                    <p className="mt-1 text-xs text-muted-foreground">Measurable keywords with an average position between 1 and 100.</p>
                    <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
                        {distribution.map(band => (
                            <li key={band.id} className="min-w-0">
                                <div className="flex justify-between gap-2 text-xs">
                                    <span>{band.label}</span><span className="tabular-nums">{number.format(band.count)}</span>
                                </div>
                                <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                                    <div className="h-full rounded-full bg-primary" style={{ width: `${100 * band.count / Math.max(1, summary.measured)}%` }} />
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </>
    );
}

function KeywordTable({ model, clientName }: { model: PositionTrackingModel; clientName: string }) {
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState<Sort>('position');
    const rows = useMemo(() => rowsForTable(model, search, sort), [model, search, sort]);
    return (
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="position-keywords-title">
            <div className="flex flex-wrap items-end justify-between gap-3 p-4">
                <div>
                    <h2 id="position-keywords-title" className="text-base font-semibold">Tracked keywords</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{rows.length} of {model.rows.length} keywords</p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs font-medium">
                        Filter keywords
                        <span className="relative">
                            <Search aria-hidden="true" className="absolute left-3 top-3.5 h-3.5 w-3.5 text-muted-foreground" />
                            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Keyword or URL" className={`${control} pl-8`} />
                        </span>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium">
                        Sort by
                        <select value={sort} onChange={event => setSort(event.target.value as Sort)} className={control}>
                            <option value="position">Best current position</option>
                            <option value="keyword">Keyword A–Z</option>
                            <option value="gains" disabled={!model.comparable}>Biggest gains</option>
                            <option value="drops" disabled={!model.comparable}>Biggest declines</option>
                        </select>
                    </label>
                    <button type="button" disabled={!rows.length} onClick={() => savedReportCsv(model, rows, clientName)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50">
                        <Download aria-hidden="true" className="h-4 w-4" /> Export CSV
                    </button>
                </div>
            </div>
            {!model.summary.measured && (
                <p className="px-4 pb-4 text-sm text-muted-foreground">None of these keywords have a measurable current average position. Missing query data is not a zero or evidence that a page stopped ranking.</p>
            )}
            {!rows.length ? <p className="border-t border-border p-4 text-sm text-muted-foreground">No keywords match the filter.</p> : (
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable position tracking table">
                    <table className="w-full min-w-[51rem] border-collapse border-t border-border text-left text-sm">
                        <caption className="sr-only">Tracked keyword average positions, movement and best measured URL</caption>
                        <thead className="bg-muted/40 text-xs text-muted-foreground">
                            <tr>
                                {['Keyword', 'Current avg. position', 'Prior avg. position', 'Movement', 'Clicks', 'Impressions', 'Best measured URL'].map(label =>
                                    <th key={label} scope="col" className="px-4 py-3 font-medium">{label}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr key={row.id} className="border-t border-border">
                                    <th scope="row" className="max-w-64 break-words px-4 py-3 font-medium">{row.keyword}</th>
                                    <td className="px-4 py-3 tabular-nums">{positionReportText(row.currentPosition)}</td>
                                    <td className="px-4 py-3 tabular-nums text-muted-foreground">{positionReportText(row.priorPosition)}</td>
                                    <td className="px-4 py-3">
                                        {row.movement ?? '—'}
                                        {row.positionDelta != null && row.positionDelta !== 0 && <span className="ml-1 whitespace-nowrap tabular-nums text-muted-foreground">({Math.abs(row.positionDelta).toFixed(1)})</span>}
                                    </td>
                                    <td className="px-4 py-3 tabular-nums">{formatCount(row.clicks)}</td>
                                    <td className="px-4 py-3 tabular-nums">{formatCount(row.impressions)}</td>
                                    <td className="max-w-64 break-all px-4 py-3">{row.bestUrl ? <a href={row.bestUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${row.bestUrl} in a new tab`} className="text-primary underline underline-offset-2">{row.bestUrl}</a> : '—'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
                Lower average position is better. Best measured URL means the page with the strongest impression-weighted average position for the keyword, not a live ranking check.
            </p>
        </section>
    );
}

function ReportControls({ organizationId, initialClientId, gscEnabled, viewer }: {
    organizationId: string; initialClientId: string; gscEnabled: boolean; viewer: boolean;
}) {
    const { clients, isLoading } = useClients({ statuses: ['Active', 'Onboarding', 'Paused'] });
    const [selection, setSelection] = useState(initialClientId);
    const [source, setSource] = useState<'semrush' | 'gsc' | 'ahrefs'>('semrush');
    const [range, setRange] = useState<PositionTrackingRange>('28');
    const [retry, setRetry] = useState(0);
    const [loaded, setLoaded] = useState<{ key: string; value: FetchState }>();
    const client = !isLoading && clients.find(candidate => candidate.id === selection);
    const clientId = client ? client.id : '';
    const key = `${clientId}:${range}:${retry}`;
    const data: FetchState = loaded?.key === key ? loaded.value : { state: 'loading' };

    useEffect(() => {
        if (!clientId || !gscEnabled || source !== 'gsc') return;
        const controller = new AbortController();
        const params = new URLSearchParams({ team: organizationId, client: clientId, days: range });
        fetch(`/api/reports/position-tracking?${params}`, { cache: 'no-store', signal: controller.signal })
            .then(async response => {
                const body = await response.json().catch(() => null);
                if (!controller.signal.aborted) {
                    const value: FetchState = response.ok && body?.state ? body
                        : { state: 'error', message: typeof body?.error === 'string' ? body.error : 'Could not load the report.' };
                    setLoaded({ key, value });
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) setLoaded({ key, value: { state: 'error', message: 'Could not load the report.' } });
            });
        return () => controller.abort();
    }, [organizationId, clientId, range, key, gscEnabled, source]);

    return (
        <>
            <div className={`grid gap-3 rounded-xl border border-border bg-card p-4 ${source === 'semrush' ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
                <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
                    Client
                    <select className={control} value={clientId} onChange={event => setSelection(event.target.value)} disabled={isLoading || !clients.length}>
                        <option value="">{isLoading ? 'Loading clients…' : clients.length ? 'Choose a client' : 'No clients available'}</option>
                        {[...clients].sort((a, b) => a.clientName.localeCompare(b.clientName)).map(c => <option key={c.id} value={c.id}>{c.clientName}</option>)}
                    </select>
                </label>
                <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
                    Position source
                    <select value={source} onChange={event => {
                        const value = event.target.value;
                        if (value === 'semrush' || value === 'ahrefs' || (value === 'gsc' && gscEnabled)) setSource(value);
                    }} className={control}>
                        <option value="semrush">Semrush Position Tracking</option>
                        <option value="gsc" disabled={!gscEnabled}>Search Console averages{!gscEnabled ? ' (disabled)' : ''}</option>
                        <option value="ahrefs">Ahrefs Rank Tracker</option>
                    </select>
                </label>
                {source !== 'semrush' && <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
                    {source === 'gsc' ? 'Comparison window' : 'Compare with'}
                    <select className={control} value={range} onChange={event => {
                        if (isPositionTrackingRange(event.target.value)) setRange(event.target.value);
                    }}>
                        {POSITION_TRACKING_RANGES.map(days => (
                            <option key={days} value={days}>{source === 'gsc' ? `Last ${days} days vs prior ${days} days` : `${days} days earlier`}</option>
                        ))}
                    </select>
                </label>}
            </div>
            {isLoading ? <p role="status" className="text-sm text-muted-foreground">Loading clients…</p> :
                !client ? <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">{clients.length ? 'Choose a client to compare its tracked keywords.' : 'There are no available clients in this organization.'}</p> :
                source === 'semrush' ? <SemrushPositionTracking key={clientId} organizationId={organizationId} clientId={clientId} clientName={client.clientName} viewer={viewer} download={downloadCsv} /> :
                source === 'ahrefs' ? <AhrefsPositionTracking key={key} organizationId={organizationId} clientId={clientId} clientName={client.clientName} range={range} viewer={viewer} download={downloadCsv} /> :
                data.state === 'loading' ? <p role="status" className="text-sm text-muted-foreground">Loading stored keyword positions…</p> :
                data.state === 'error' ? <div className="rounded-xl border border-border bg-card p-4 text-sm"><p role="alert">{data.message}</p><button type="button" onClick={() => setRetry(value => value + 1)} className="mt-2 text-primary underline">Try again</button></div> :
                data.state === 'no_keywords' ? <p className="rounded-xl border border-border bg-card p-4 text-sm">No keywords tracked. Add terms from the client’s <Link href={`/workspace/${clientId}?tab=insights`} className="text-primary underline">search workspace</Link> and return here.</p> :
                data.state === 'disconnected' ? <p className="rounded-xl border border-border bg-card p-4 text-sm">Search Console isn’t connected. <Link href={`/workspace/${clientId}?tab=integrations&setup=search-console`} className="text-primary underline">Open the client’s integration settings</Link>.</p> :
                data.state === 'no_history' ? <p className="rounded-xl border border-border bg-card p-4 text-sm">Search Console is connected, but no finalized web-search history is stored yet. Check back after the client’s history sync completes.</p> :
                <><Scorecard model={data.model} /><KeywordTable key={key} model={data.model} clientName={client.clientName} /></>}
        </>
    );
}

export function PositionTrackingReport({ enabled, initialClientId }: { enabled: boolean; initialClientId: string }) {
    const { organization, isLoading, memberships } = useOrganization();
    const viewer = memberships.find(member => member.organizationId === organization?.id)?.role === 'viewer';
    return (
        <section aria-labelledby="position-report-heading" className="mx-auto w-full min-w-0 max-w-7xl space-y-5 px-4 py-5 sm:px-6">
            <Link href={reportsNavHref()} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
                <ChevronLeft aria-hidden="true" className="h-4 w-4" /> Reports
            </Link>
            <header>
                <p className="flex items-center gap-2 text-xs font-medium text-primary"><BarChart3 aria-hidden="true" className="h-4 w-4" /> Search reporting</p>
                <h1 id="position-report-heading" className="mt-2 text-3xl font-bold tracking-tight">Position Tracking Report</h1>
                <p className="mt-2 max-w-3xl text-sm text-muted-foreground">Compare ranks from your existing Semrush Position Tracking projects. Search Console averages and Ahrefs Rank Tracker remain separate sources.</p>
            </header>
            {isLoading ? (
                <p role="status" className="text-sm text-muted-foreground">Loading the organization…</p>
            ) : organization ? (
                <ReportControls key={organization.id} organizationId={organization.id} initialClientId={initialClientId} gscEnabled={enabled} viewer={viewer} />
            ) : <p className="rounded-xl border border-border bg-card p-4 text-sm">Select an organization to view this report.</p>}
            <aside className="rounded-xl border border-border bg-muted/25 p-4 text-sm">
                <p className="font-medium">About the sources</p>
                <p className="mt-1 text-muted-foreground">
                    Semrush uses the campaign’s tracking settings and saved comparison dates. Follow the unit estimate before loading a page of ranking data.
                </p>
                <p className="mt-1 text-muted-foreground">
                    {POSITION_TRACKING_METHOD}. The current window ends on the latest stored final day. These impression-weighted averages are not ranks for a specific city or device.
                    {!enabled && ' Search Console keyword tracking is disabled on this deployment.'}
                </p>
                <p className="mt-2 text-muted-foreground">
                    Ahrefs uses the locations configured in the client’s Rank Tracker project. To include ranks in a saved report, use <strong>All keywords rankings</strong> in the <Link href={reportsBuilderHref()} className="text-primary underline underline-offset-2">Report Builder</Link>.
                </p>
            </aside>
        </section>
    );
}
