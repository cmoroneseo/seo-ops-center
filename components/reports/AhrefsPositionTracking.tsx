'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ptToday } from '@/lib/sync/months';
import { dateOffset } from '@/lib/gsc/history';
import {
    AHREFS_POSITION_HISTORY_DAYS,
    ahrefsPositionCsv,
    type AhrefsPositionReport,
    type RankDevice,
} from '@/lib/reports/position-tracking-ahrefs';
import type { PositionTrackingRange } from '@/lib/reports/position-tracking';

export function AhrefsPositionTracking({
    organizationId, clientId, clientName, range, viewer, download,
}: {
    organizationId: string;
    clientId: string;
    clientName: string;
    range: PositionTrackingRange;
    viewer: boolean;
    download: (csv: string, name: string) => void;
}) {
    const [today] = useState(() => ptToday(new Date()));
    const [currentDate, setCurrentDate] = useState(today);
    const [device, setDevice] = useState<RankDevice>('desktop');
    const [location, setLocation] = useState('');
    const [result, setResult] = useState<AhrefsPositionReport | null>(null);
    const [running, setRunning] = useState(false);
    const [error, setError] = useState('');
    const active = useRef<AbortController | null>(null);
    useEffect(() => () => active.current?.abort(), []);
    const minDate = dateOffset(today, -AHREFS_POSITION_HISTORY_DAYS);
    const priorDate = currentDate && currentDate >= minDate && currentDate <= today
        ? dateOffset(currentDate, -Number(range)) : '';
    const choices = result?.state === 'ready' ? [...new Set(result.rows.flatMap(row => row.location ?? []))].sort() : [];
    const shown = result?.state === 'ready' ? result.rows.filter(row => !location || row.location === location) : [];
    const control = 'min-h-10 rounded-md border border-border bg-background px-3 text-sm';

    function clear() {
        setError('');
        setResult(null);
        setLocation('');
    }

    async function load() {
        if (running || !priorDate || viewer) return;
        const controller = new AbortController();
        active.current = controller;
        clear();
        setRunning(true);
        try {
            const response = await fetch('/api/reports/position-tracking/ahrefs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                cache: 'no-store',
                body: JSON.stringify({ team: organizationId, client: clientId, days: range, currentDate, device }),
            });
            const body = await response.json().catch(() => null);
            if (controller.signal.aborted) return;
            if (!response.ok || (body?.state !== 'ready' && body?.state !== 'not_configured')) {
                setError(typeof body?.error === 'string' ? body.error : 'Could not load Ahrefs ranks.');
            } else setResult(body);
        } catch {
            if (!controller.signal.aborted) setError('Could not load Ahrefs ranks. Try again.');
        } finally {
            if (!controller.signal.aborted) setRunning(false);
        }
    }

    return (
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="ahrefs-position-heading">
            <div className="p-4">
                <h2 id="ahrefs-position-heading" className="font-semibold">Ahrefs Rank Tracker</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                    Tracked Google organic positions from this client’s connected Ahrefs project. The two dates select retained snapshots, not a new live search. Last checked dates show when Ahrefs saw the results.
                </p>
                <div className="mt-4 flex flex-wrap items-end gap-3">
                    <label className="flex flex-col gap-1 text-xs font-medium">
                        Current snapshot date
                        <input type="date" value={currentDate} min={minDate} max={today} disabled={running || viewer} onChange={event => { setCurrentDate(event.target.value); clear(); }} className={control} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium">
                        Device
                        <select value={device} disabled={running || viewer} onChange={event => { setDevice(event.target.value === 'mobile' ? 'mobile' : 'desktop'); clear(); }} className={control}>
                            <option value="desktop">Desktop</option>
                            <option value="mobile">Mobile</option>
                        </select>
                    </label>
                    <button type="button" onClick={() => void load()} disabled={running || !priorDate || viewer} className="min-h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                        {running ? 'Loading Ahrefs ranks…' : 'Load Ahrefs ranks'}
                    </button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{viewer ? 'Only organization staff can request Ahrefs data.' : priorDate ? `Comparison snapshot date: ${priorDate}` : 'Choose a valid date within the last 180 days.'}</p>
                {running && <p role="status" className="sr-only">Loading Rank Tracker snapshots</p>}
                {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
                {result?.state === 'not_configured' && <p className="mt-3 text-sm">
                    No Ahrefs Rank Tracker project is configured for this client. <Link className="text-primary underline" href={`/workspace/${clientId}?tab=integrations`}>Open integrations</Link>.
                </p>}
                {result?.state === 'ready' && !result.rows.length && <p className="mt-3 text-sm">Ahrefs returned no tracked keywords for those dates and device.</p>}
            </div>
            {result?.state === 'ready' && result.rows.length > 0 && (
                <>
                    <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border p-4">
                        <p className="max-w-xl text-sm text-muted-foreground">
                            {result.currentDate} vs {result.priorDate} · {result.device} · {shown.length} of {result.rows.length} returned.
                            {' '}Up to {result.rowLimit} rows from the project, ordered by position.
                            {result.rows.length === result.rowLimit && ' This may be a subset of the project.'}
                        </p>
                        <div className="flex flex-wrap items-end gap-2">
                            {choices.length > 0 && <label className="flex flex-col gap-1 text-xs font-medium">
                                Filter returned locations
                                <select value={location} onChange={event => setLocation(event.target.value)} className={control}>
                                    <option value="">All returned locations</option>
                                    {choices.map(item => <option key={item}>{item}</option>)}
                                </select>
                            </label>}
                            <button type="button" onClick={() => download(ahrefsPositionCsv(result, shown, clientName), `ahrefs-positions-${result.currentDate}.csv`)} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border px-3 text-sm hover:bg-muted">
                                <Download aria-hidden="true" className="h-4 w-4" /> Export CSV
                            </button>
                        </div>
                    </div>
                    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable Ahrefs rankings table">
                        <table className="w-full min-w-[55rem] border-collapse border-t border-border text-left text-sm">
                            <caption className="sr-only">Ahrefs Google positions, tracked locations and last checked dates</caption>
                            <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>
                                {['Keyword', 'Tracked location', 'Position', 'Prior position', 'Movement', 'Last checked (current / prior)', 'Ranking URL'].map(header =>
                                    <th key={header} scope="col" className="px-4 py-3 font-medium">{header}</th>)}
                            </tr></thead>
                            <tbody>
                                {shown.map((row, index) => {
                                    const differentLocation = row.location && row.priorLocation && row.location !== row.priorLocation;
                                    return <tr key={`${row.keyword}|${row.location}|${index}`} className="border-t border-border">
                                        <th scope="row" className="max-w-56 break-words px-4 py-3 font-medium">{row.keyword}</th>
                                        <td className="px-4 py-3">{row.location ?? 'Not returned'}{differentLocation && <span className="block text-xs text-muted-foreground">Prior: {row.priorLocation}</span>}</td>
                                        <td className="px-4 py-3 tabular-nums">{row.position ?? '—'}</td>
                                        <td className="px-4 py-3 tabular-nums">{row.priorPosition ?? '—'}</td>
                                        <td className="px-4 py-3 tabular-nums">{row.movement === null ? '—' : row.movement > 0 ? `Up ${row.movement}` : row.movement < 0 ? `Down ${-row.movement}` : 'Unchanged'}</td>
                                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">{row.checkedAt ?? '—'} / {row.priorCheckedAt ?? '—'}</td>
                                        <td className="max-w-52 break-all px-4 py-3">
                                            {row.rankingUrl ? <a href={row.rankingUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${row.rankingUrl} in a new tab`} className="text-primary underline">{row.rankingUrl}</a> : '—'}
                                        </td>
                                    </tr>;
                                })}
                            </tbody>
                        </table>
                    </div>
                    <p className="border-t border-border p-4 text-xs text-muted-foreground">A dash means no position or no comparable movement was returned. A change in tracked location is not reported as movement.</p>
                </>
            )}
        </section>
    );
}
