'use client';

import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { dateOffset } from '@/lib/gsc/history';
import {
    SEMRUSH_HISTORY_DAYS,
    SEMRUSH_POSITION_MAX_OFFSET,
    SEMRUSH_POSITION_PAGE_SIZE,
    SEMRUSH_POSITION_UNITS_PER_ROW,
    semrushPositionCsv,
    type SemrushPositionCampaign,
    type SemrushPositionPage,
    type SemrushPositionResponse,
} from '@/lib/reports/position-tracking-semrush';

const button = 'inline-flex min-h-10 items-center gap-2 rounded-md border border-border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50';
const control = 'min-h-10 w-full rounded-md border border-border bg-background px-3 text-sm';
const maxUnits = SEMRUSH_POSITION_PAGE_SIZE * SEMRUSH_POSITION_UNITS_PER_ROW;

function display(value: string | null) {
    return value ? value.toLowerCase().replace(/_/g, ' ').replace(/^./, initial => initial.toUpperCase()) : 'Not stated';
}
function campaignLabel(campaign: SemrushPositionCampaign) {
    return `${campaign.title} · ${campaign.location ?? 'Location not stated'} · ${display(campaign.device)} · ${display(campaign.engine)}${campaign.language ? ` · ${campaign.language.toUpperCase()}` : ''}`;
}
function suggestedPrior(available: string[], current: string) {
    if (!current) return '';
    const earlier = available.filter(date => date < current);
    return earlier.find(date => date <= dateOffset(current, -28)) ?? earlier.at(-1) ?? '';
}

export function SemrushPositionTracking({ organizationId, clientId, clientName, viewer, download }: {
    organizationId: string; clientId: string; clientName: string; viewer: boolean;
    download: (csv: string, name: string) => void;
}) {
    const [campaigns, setCampaigns] = useState<SemrushPositionCampaign[] | null>(null);
    const [campaignId, setCampaignId] = useState('');
    const [dates, setDates] = useState<string[] | null>(null);
    const [priorDate, setPriorDate] = useState('');
    const [currentDate, setCurrentDate] = useState('');
    const [result, setResult] = useState<SemrushPositionPage | null>(null);
    const [notConfigured, setNotConfigured] = useState(false);
    const [busy, setBusy] = useState<'campaigns' | 'dates' | 'positions' | null>(null);
    const [error, setError] = useState('');
    const active = useRef<AbortController | null>(null);
    useEffect(() => () => active.current?.abort(), []);

    const selectedCampaign = campaigns?.find(campaign => campaign.id === campaignId);
    const valid = dates?.includes(currentDate) && dates.includes(priorDate) && priorDate < currentDate;

    async function request(action: NonNullable<typeof busy>, args?: { offset?: number }) {
        if (active.current || viewer) return;
        const controller = new AbortController();
        active.current = controller;
        setBusy(action);
        setError('');
        setNotConfigured(false);
        if (action !== 'positions') {
            setDates(null);
            setResult(null);
        }
        try {
            const response = await fetch('/api/reports/position-tracking/semrush', {
                method: 'POST', cache: 'no-store', signal: controller.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action, team: organizationId, client: clientId,
                    campaignId, priorDate, currentDate, offset: args?.offset ?? 0,
                }),
            });
            const body = await response.json().catch(() => null);
            if (controller.signal.aborted) return;
            if (!response.ok || !body?.state) {
                setError(typeof body?.error === 'string' ? body.error : 'Could not load Semrush Position Tracking.');
                return;
            }
            const output = body as SemrushPositionResponse;
            if (output.state === 'not_configured') {
                setNotConfigured(true);
                setCampaigns(null);
                setCampaignId('');
                setDates(null);
                setResult(null);
            } else if (output.state === 'campaigns') {
                setCampaigns(output.campaigns);
                setCampaignId(output.campaigns.find(campaign => campaign.id === campaignId)?.id ?? output.campaigns[0]?.id ?? '');
            } else if (output.state === 'dates') {
                const latest = output.dates[0] ?? '';
                setDates(output.dates);
                setCurrentDate(latest);
                setPriorDate(suggestedPrior(output.dates, latest));
            } else if (output.state === 'positions') {
                setResult(output);
            }
        } catch {
            if (!controller.signal.aborted) setError('Could not load Semrush Position Tracking. Try again.');
        } finally {
            active.current = null;
            if (!controller.signal.aborted) setBusy(null);
        }
    }

    return (
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="semrush-position-heading">
            <div className="space-y-4 p-4 sm:p-5">
                <header>
                    <h2 id="semrush-position-heading" className="font-semibold">Semrush Position Tracking</h2>
                    <p className="mt-1 text-sm text-muted-foreground">Compare saved organic positions from this client’s existing Semrush project. Each campaign has its own search engine, device and location.</p>
                </header>
                {viewer ? <p className="text-sm text-muted-foreground">Organization staff can load Semrush data.</p> : (
                    <div className="flex flex-wrap items-end gap-3">
                        <button type="button" className={button} disabled={busy != null} onClick={() => void request('campaigns')}>
                            {busy === 'campaigns' ? 'Loading campaigns…' : campaigns ? 'Refresh campaigns' : 'Load Semrush campaigns'}
                        </button>
                        {campaigns && campaigns.length > 0 && (
                            <>
                                <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs font-medium">
                                    Campaign
                                    <select value={campaignId} className={control} disabled={busy != null} onChange={event => {
                                        setCampaignId(event.target.value); setDates(null); setResult(null); setError('');
                                    }}>
                                        {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{campaignLabel(campaign)}</option>)}
                                    </select>
                                </label>
                                <button type="button" className={button} disabled={!campaignId || busy != null} onClick={() => void request('dates')}>
                                    {busy === 'dates' ? 'Looking up dates…' : 'Find snapshot dates'}
                                </button>
                            </>
                        )}
                    </div>
                )}
                {selectedCampaign && <p className="text-sm text-muted-foreground">{campaignLabel(selectedCampaign)}{selectedCampaign.trackedTarget ? ` · ${selectedCampaign.trackedTarget}` : ''}</p>}
                {notConfigured && <p className="rounded-md border border-border p-3 text-sm">
                    The organization’s Semrush v4 API key or this client’s project mapping is missing. An admin can verify the client’s <Link href={`/workspace/${clientId}?tab=integrations`} className="text-primary underline">integration settings</Link>.
                </p>}
                {campaigns?.length === 0 && <p className="text-sm text-muted-foreground">No Position Tracking campaigns were returned for the mapped project.</p>}
                {dates && dates.length < 2 && (
                    <p className="text-sm text-muted-foreground">Fewer than two stored Semrush snapshots are available in the last {SEMRUSH_HISTORY_DAYS} days for this campaign.</p>
                )}
                {dates && dates.length >= 2 && (
                    <>
                        <div className="flex flex-wrap items-end gap-3">
                            <label className="flex flex-col gap-1 text-xs font-medium">
                                Current snapshot
                                <select className={control} value={currentDate} disabled={busy != null} onChange={event => {
                                    setCurrentDate(event.target.value); setPriorDate(suggestedPrior(dates, event.target.value)); setResult(null); setError('');
                                }}>
                                    {dates.slice(0, -1).map(date => <option key={date}>{date}</option>)}
                                </select>
                            </label>
                            <label className="flex flex-col gap-1 text-xs font-medium">
                                Compare with
                                <select className={control} value={priorDate} disabled={busy != null} onChange={event => {
                                    setPriorDate(event.target.value); setResult(null); setError('');
                                }}>
                                    {dates.filter(date => date < currentDate).map(date => <option key={date}>{date}</option>)}
                                </select>
                            </label>
                            <button type="button" disabled={!valid || busy != null} onClick={() => void request('positions')} className={`${button} border-transparent bg-primary text-primary-foreground hover:bg-primary/90`}>
                                {busy === 'positions' ? 'Loading Semrush ranks…' : 'Load Semrush ranks'}
                            </button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            Loading ranks or another page requests up to {SEMRUSH_POSITION_PAGE_SIZE} keywords and uses up to {maxUnits} Semrush API units. Campaign and date lookups do not use units. No automatic loads.
                        </p>
                    </>
                )}
                {busy && <p role="status" className="sr-only">Loading Semrush {busy}</p>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </div>
            {result && (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4 sm:px-5">
                        <div>
                            <p className="text-sm font-medium">{result.currentDate} vs {result.priorDate}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                                {result.rows.length > 0 ? `Rows ${result.offset + 1}–${result.offset + result.rows.length} of ${result.total}. ` : 'No keyword rankings were returned. '}
                                {result.nextOffset === null && result.offset >= SEMRUSH_POSITION_MAX_OFFSET && result.total > result.offset + result.rows.length && 'The report stops at 1,000 matching rows.'}
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button type="button" className={button} disabled={!result.rows.length || busy != null}
                                onClick={() => download(semrushPositionCsv(result, clientName), `semrush-positions-${result.currentDate}-page-${1 + result.offset / SEMRUSH_POSITION_PAGE_SIZE}.csv`)}>
                                <Download aria-hidden="true" className="h-4 w-4" /> Export this page
                            </button>
                            {result.offset > 0 && <button type="button" className={button} disabled={busy != null} onClick={() => void request('positions', { offset: result.offset - SEMRUSH_POSITION_PAGE_SIZE })}>Load previous page</button>}
                            {result.nextOffset !== null && <button type="button" className={button} disabled={busy != null} onClick={() => void request('positions', { offset: result.nextOffset! })}>Load next page</button>}
                        </div>
                    </div>
                    {result.rows.length > 0 && <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable Semrush positions">
                        <table className="w-full min-w-[43rem] border-collapse border-t border-border text-left text-sm">
                            <caption className="sr-only">Semrush organic positions by tracked keyword for the selected campaign</caption>
                            <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>
                                {['Keyword', 'Current position', 'Prior position', 'Movement', 'Current ranking URL'].map(header => (
                                    <th key={header} scope="col" className="px-4 py-3 font-medium">{header}</th>
                                ))}
                            </tr></thead>
                            <tbody>{result.rows.map((row, index) => (
                                <tr key={`${row.keyword}:${index}`} className="border-t border-border">
                                    <th scope="row" className="max-w-64 break-words px-4 py-3 font-medium">{row.keyword}</th>
                                    <td className="px-4 py-3 tabular-nums">{row.position ?? '—'}</td>
                                    <td className="px-4 py-3 tabular-nums">{row.priorPosition ?? '—'}</td>
                                    <td className="px-4 py-3 tabular-nums">{row.movement === null ? '—' : row.movement > 0 ? `Up ${row.movement}` : row.movement < 0 ? `Down ${-row.movement}` : 'Unchanged'}</td>
                                    <td className="max-w-64 break-all px-4 py-3">{row.url ? <a href={row.url} aria-label={`Open ${row.url} in a new tab`} target="_blank" rel="noopener noreferrer" className="text-primary underline">{row.url}</a> : '—'}</td>
                                </tr>
                            ))}</tbody>
                        </table>
                    </div>}
                    <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">A dash means Semrush did not return a measurable position for that snapshot. It is not position zero or a confirmed ranking loss.</p>
                </>
            )}
        </section>
    );
}
