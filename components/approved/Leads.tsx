'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDay, formatDayWithYear, formatPt, ptLocalToIso } from '@/lib/change-log/time';
import { dateOffset } from '@/lib/gsc/history';
import { inclusiveDays, LOOKBACK_DAYS, rollingSpan, type DateSpan } from '@/lib/search-reporting/range';
import { normalizeTrackedUrl } from '@/lib/search-reporting/tracked-pages';
import { ptToday } from '@/lib/sync/months';
import { countLabel, leadBreakdown } from '@/lib/whatconverts/labels';
import type { LeadsReport } from '@/lib/whatconverts/leads';

type Page = LeadsReport['pages'][number];
type Lead = LeadsReport['recent'][number];
type Summary = { total: number; organic: number; gbp: number; ai: number };
const endpoint = (id: string) => '/api/clients/' + encodeURIComponent(id) + '/whatconverts';
const number = (value?: number | null) => value == null ? '—' : value.toLocaleString();
const percent = (value?: number | null) => value == null ? '—' : +(100 * value).toFixed(1) + '%';

// Same UTC calendar anchor as the Tracked Pages inventory. Only the server trims
// an incomplete Pacific day, after consulting actual sync coverage.
export function calendarSpan(days: number) {
    return rollingSpan(new Date().toISOString().slice(0, 10), days);
}

function useLeads<T>(clientId: string, span: DateSpan, summary = false) {
    const url = endpoint(clientId) + '/leads?' + new URLSearchParams({ ...span, ...(summary ? { summary: '1' } : {}) });
    const [attempt, reload] = useState(0);
    const [result, setResult] = useState<{ url: string; data?: T; failed?: boolean }>();
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
                if (!response.ok) throw new Error();
                const data = await response.json();
                if (!controller.signal.aborted) setResult({ url, data });
            } catch {
                if (!controller.signal.aborted) setResult({ url, failed: true });
            }
        }
        void load();
        return () => controller.abort();
    }, [url, attempt]);
    return { ...(result?.url === url ? result : {}), refresh: () => { setResult(undefined); reload(n => n + 1); } };
}

export function LeadsSummary({ clientId, days, href }: { clientId: string; days: number; href: string }) {
    const { data } = useLeads<{ summary: Summary | null }>(clientId, calendarSpan(days), true);
    const summary = data?.summary;
    return <article>
        <Link className="seoLeadSummary" href={href}>
            <h2>SEO Leads <ArrowRight /></h2>
            <strong>{number(summary?.total)}</strong>
            <span>Organic {number(summary?.organic)} · GBP {number(summary?.gbp)}
                {summary && summary.ai > 0 ? ' · AI ' + number(summary.ai) : ''}</span>
        </Link>
    </article>;
}

function Delta({ value, rate = false }: { value?: number | null; rate?: boolean }) {
    const amount = value == null ? null : rate ? +(value * 100).toFixed(1) : value;
    return <span className={amount ? 'delta' + (amount < 0 ? ' down' : '') : 'muted'} title="Change from previous period">
        {amount == null ? '—' : (amount > 0 ? '+' : '') + number(amount) + (rate ? ' pp' : '')}
    </span>;
}

function Kpis({ data }: { data?: LeadsReport }) {
    const rates = data?.kpis?.callRates;
    return <article className="leadKpis" aria-label="SEO lead metrics">
        {(['total', 'organic', 'gbp', 'ai'] as const).map((key, index) => {
            const values = data?.kpis?.[key];
            return <div key={key}>
                <h3>{['Total SEO Leads', 'Organic SEO', 'GBP', 'AI Search'][index]}</h3>
                <div><strong>{number(values?.total)}</strong> <Delta value={data?.deltas?.[key]} /></div>
                <small>{values ? <>
                    {leadBreakdown(values)}
                    <br />{countLabel(values.qualifiedCalls, 'qualified call')}
                </> : '—'}</small>
            </div>;
        })}
        <div>
            <h3>Call answer &amp; qualified rate</h3>
            <div><strong>{percent(rates?.answerRate)}</strong> <Delta value={data?.deltas?.answerRate} rate /></div>
            <small>{rates ? <>
                {rates.answered} answered · {rates.missed} missed{rates.unknown > 0 && ' · ' + rates.unknown + ' unknown'}
                <br />{percent(rates.qualifiedRate)} qualified ({rates.qualifiedCalls}/{rates.calls}){' '}
                <Delta value={data?.deltas?.qualifiedRate} rate />
            </> : '—'}</small>
        </div>
    </article>;
}

// The sync endpoint takes UTC instants. Resolve both local midnights separately
// so a 90-day backfill includes the whole first and last day even across DST.
function backfill(end: string) {
    const after = dateOffset(end, 1);
    return {
        startDateIso: ptLocalToIso(dateOffset(after, -90) + 'T00:00'),
        endDateIso: ptLocalToIso(after + 'T00:00'),
    };
}

function SyncHealth({ clientId, data, refresh }: { clientId: string; data: LeadsReport; refresh: () => void }) {
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const status = !data.connected ? 'WhatConverts is disconnected or sync is disabled.'
        : data.syncStatus === 'unmapped' ? 'No WhatConverts profile is mapped to this client.'
        : data.syncStatus === 'never_synced' ? 'This profile has never synced.'
        : data.syncStatus === 'invalid_profile_410' ? 'WhatConverts profile is unavailable (410). Check the mapping.'
        : data.syncStatus === 'error' ? data.lastError || 'WhatConverts sync failed.'
        : !data.isWindowCovered ? data.end < data.start ? 'This range has no complete Pacific days yet.'
            : 'WhatConverts has not synced the entire selected period.' : null;
    const canSync = data.canManageIntegrations && data.connected && data.syncStatus !== 'unmapped';
    async function sync(history: boolean) {
        setBusy(true);
        setFailed(false);
        try {
            const response = await fetch(endpoint(clientId) + '/sync', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(history ? backfill(data.end) : {}),
            });
            if (!response.ok && response.status !== 410 && response.status !== 502) throw new Error();
            refresh();
        } catch {
            setFailed(true);
        } finally {
            setBusy(false);
        }
    }
    return <>
        <div className="leadTools">
            <span className="muted">Last synced {data.lastSyncedAt ? formatPt(data.lastSyncedAt) : '—'}</span>
            {canSync && <>
                <button className="action" disabled={busy} onClick={() => void sync(false)}>
                    <RefreshCw />{busy ? 'Syncing…' : 'Sync now'}
                </button>
                {!data.isWindowCovered && data.end >= data.start && data.syncStatus !== 'invalid_profile_410' &&
                    <button className="action" disabled={busy} title={'90 Pacific days through ' + data.end}
                        onClick={() => void sync(true)}>Backfill 90d</button>}
            </>}
        </div>
        {failed && <p role="alert" className="leadNotice">Unable to sync. Check the connection and try again.</p>}
        {status && <p className="leadNotice" role="status">{status}{' '}
            {data.canManageIntegrations && <Link href={'/workspace/' + encodeURIComponent(clientId) + '?tab=integrations'}>Integrations</Link>}
        </p>}
        {data.highMissedCallAlert && <p role="status" className="leadNotice">
            {percent(data.missedCallRate)} of SEO calls with a known outcome were missed. Review the recent calls below.
        </p>}
    </>;
}

function Trend({ trend }: { trend: LeadsReport['trend'] }) {
    const [qualified, setQualified] = useState(false);
    const [type, setType] = useState<'All' | 'Calls' | 'Forms'>('All');
    const key = qualified ? 'qualifiedCalls' : type === 'Calls' ? 'calls' : type === 'Forms' ? 'forms' : 'total';
    const points = trend.map(day => ({ date: day.date, organic: day.organic[key], gbp: day.gbp[key], ai: day.ai[key] }));
    return <article>
        <div className="leadTools">
            <h2>Daily SEO leads</h2>
            <div className="uiChoice" role="group" aria-label="Lead qualification">
                <button aria-pressed={!qualified} onClick={() => setQualified(false)}>All</button>
                <button aria-pressed={qualified} onClick={() => {
                    setQualified(true);
                    if (type === 'Forms') setType('Calls');
                }}>Qualified only</button>
            </div>
            <div className="uiChoice" role="group" aria-label="Trend lead type">
                {(['All', 'Calls', 'Forms'] as const).map(option =>
                    <button key={option} aria-pressed={type === option} onClick={() => {
                        setType(option);
                        if (option === 'Forms') setQualified(false);
                    }}>{option}</button>)}
            </div>
        </div>
        <div className="leadLegend">
            <span style={{ color: 'var(--series)' }}>● Organic SEO</span>
            <span style={{ color: 'var(--teal)' }}>● GBP</span>
            <span style={{ color: 'var(--violet)' }}>● AI Search</span>
        </div>
        {points.some(p => p.organic || p.gbp || p.ai) ? <div className="leadPlot">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 245 }}>
                <BarChart data={points} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--line)" />
                    <XAxis dataKey="date" tickFormatter={formatDay} minTickGap={24} stroke="var(--gray)" tickLine={false} />
                    <YAxis allowDecimals={false} width={40} stroke="var(--gray)" axisLine={false} tickLine={false} />
                    <Tooltip labelFormatter={label => formatDayWithYear(String(label))} cursor={{ fill: 'var(--wash)' }}
                        contentStyle={{ background: 'var(--surface)', borderColor: 'var(--line)', borderRadius: 8 }} />
                    <Bar stackId="leads" dataKey="organic" name="Organic SEO" fill="var(--series)" maxBarSize={48} isAnimationActive={false} />
                    <Bar stackId="leads" dataKey="gbp" name="GBP" fill="var(--teal)" maxBarSize={48} isAnimationActive={false} />
                    <Bar stackId="leads" dataKey="ai" name="AI Search" fill="var(--violet)" maxBarSize={48} isAnimationActive={false} />
                </BarChart>
            </ResponsiveContainer>
        </div> : <p className="empty">No leads match this selection.</p>}
        {trend.length > 0 && <details className="leadDaily">
            <summary>View daily leads</summary>
            <table aria-label="Daily SEO leads">
                <thead><tr><th>Date (PT)</th><th>Organic SEO</th><th>GBP</th><th>AI Search</th></tr></thead>
                <tbody>{trend.map(day => <tr key={day.date}>
                    <th scope="row">{formatDayWithYear(day.date)}</th>
                    <td>{number(day.organic.total)}</td>
                    <td>{number(day.gbp.total)}</td>
                    <td>{number(day.ai.total)}</td>
                </tr>)}</tbody>
            </table>
        </details>}
    </article>;
}

function LeadPages({ clientId, data }: { clientId: string; data: LeadsReport }) {
    const [added, setAdded] = useState(new Set<string>());
    const [pending, setPending] = useState<string>();
    const [failed, setFailed] = useState(false);
    async function track(page: Page) {
        setPending(page.pageKey);
        setFailed(false);
        try {
            // Alias landing hosts share the normalized client key. Post the client
            // host for those aliases so the tracked-page domain check still applies.
            const url = normalizeTrackedUrl(page.canonicalUrl) === page.pageKey ? page.canonicalUrl : 'https://' + page.pageKey;
            const response = await fetch('/api/search-reporting/tracked-pages?clientId=' + encodeURIComponent(clientId), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'add-url', url, leadPageKey: page.pageKey,
                    title: page.pageKey.slice(0, 200), pageType: 'Other', trackingMode: 'optimization', eventDate: ptToday(new Date()) }),
            });
            if (!response.ok) throw new Error();
            setAdded(old => new Set(old).add(page.pageKey));
        } catch {
            setFailed(true);
        } finally {
            setPending(undefined);
        }
    }
    function cells(row: NonNullable<LeadsReport['unattributedOrganic']>) {
        return <>
            <td>{number(row.calls)} <small>({number(row.qualifiedCalls)} qualified)</small></td>
            <td>{number(row.forms)}</td><td>{number(row.textMessages)}</td><td><b>{number(row.totalLeads)}</b></td>
            <td>{number(row.aiLeads)}</td>
            <td>{row.lastLeadDatePt ? formatDayWithYear(row.lastLeadDatePt) : '—'}</td>
        </>;
    }
    const missing = data.unattributedOrganic;
    const hasMissing = !!(missing && (missing.totalLeads || missing.aiLeads));
    return <article>
        <h2>Top Lead-Driving Pages <small>Organic SEO &amp; AI Search</small></h2>
        {failed && <p role="alert" className="leadNotice">Could not track this page. Check the client domain and your permissions.</p>}
        {data.pages.length || hasMissing ? <div className="leadScroll">
            <table aria-label="Organic and AI lead-driving pages">
                <thead><tr>{['Page URL', 'Status', 'Calls', 'Forms', 'Texts', 'Total Leads', 'AI', 'Last Lead Date'].map(label =>
                    <th key={label}>{label}</th>)}</tr></thead>
                <tbody>{data.pages.map(page => {
                    const tracked = page.tracked || added.has(page.pageKey);
                    return <tr key={page.pageKey}>
                        <td className="leadPath"><a href={page.canonicalUrl} target="_blank" rel="noreferrer">{page.canonicalUrl}</a></td>
                        <td><span className="uiBadge" style={{ color: tracked ? 'var(--success)' : undefined }}>
                            {tracked ? 'Tracked' : 'Untracked'}</span>
                            {!tracked && data.canTrackPages && <button disabled={!!pending} onClick={() => void track(page)}>
                                {pending === page.pageKey ? 'Tracking…' : '+ Track page'}
                            </button>}
                        </td>
                        {cells(page)}
                    </tr>;
                })}</tbody>
                {hasMissing && missing && <tfoot><tr><td colSpan={2}>No landing page</td>{cells(missing)}</tr></tfoot>}
            </table>
        </div> : <p className="empty">No organic or AI Search leads in this period.</p>}
    </article>;
}

function Outcome({ lead }: { lead: Lead }) {
    if (lead.leadType !== 'Phone Call') return <>—</>;
    const seconds = lead.callDurationSeconds;
    return <>{lead.answerStatus || 'Unknown'}
        {seconds != null && ' · ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')}{' '}
        {lead.isQualifiedCall && <span className="uiBadge" style={{ color: 'var(--success)' }}>Qualified</span>}
    </>;
}

const channelFilters = [
    ['all', 'All SEO'], ['organic', 'Organic'], ['gbp', 'GBP'], ['ai', 'AI Search'],
] as const;

function channelBadge(bucket: Lead['channelBucket']) {
    if (bucket === 'gbp') return { label: 'GBP', color: 'var(--teal)' };
    if (bucket === 'ai') return { label: 'AI Search', color: 'var(--violet)' };
    return { label: 'Organic', color: 'var(--series)' };
}

function Recent({ recent }: { recent: Lead[] }) {
    const [channel, setChannel] = useState<(typeof channelFilters)[number][0]>('all');
    const [type, setType] = useState('All');
    const [qualified, setQualified] = useState(false);
    const rows = recent.filter(row => (channel === 'all' || channel === row.channelBucket) &&
        (type === 'All' || row.leadType === type) && (!qualified || row.isQualifiedCall));
    return <article>
        <div className="leadTools">
            <h2>Recent SEO Leads</h2>
            <div className="uiChoice" role="group" aria-label="Recent lead channel">
                {channelFilters.map(([value, label]) => <button key={value} aria-pressed={channel === value}
                    onClick={() => setChannel(value)}>{label}</button>)}
            </div>
            <select className="action" aria-label="Recent lead type" value={type} onChange={e => setType(e.target.value)}>
                {['All', 'Phone Call', 'Web Form', 'Text Message'].map(value => <option key={value}>{value}</option>)}
            </select>
            <label><input type="checkbox" checked={qualified} onChange={e => setQualified(e.target.checked)} /> Qualified only</label>
        </div>
        {recent.length === 200 && <p className="leadNote">Filters apply to the latest 200 SEO leads.</p>}
        {rows.length ? <div className="leadScroll">
            <table aria-label="Recent SEO leads">
                <thead><tr>{['Date (PT)', 'Channel', 'Type', 'Landing Path', 'Call Outcome', 'Tracking Line'].map(label =>
                    <th key={label}>{label}</th>)}</tr></thead>
                <tbody>{rows.map(row => {
                    const badge = channelBadge(row.channelBucket);
                    return <tr key={row.leadId}>
                        <td><time dateTime={row.dateCreated}>{formatPt(row.dateCreated)}</time></td>
                        <td><span className="uiBadge" style={{ color: badge.color }}>{badge.label}</span>
                            {row.channelBucket === 'ai' && row.leadSource ? <> <small>{row.leadSource}</small></> : null}</td>
                        <td>{row.leadType === 'Phone Call' ? 'Call' : row.leadType === 'Web Form' ? 'Form' : 'Text'}</td>
                        <td className="leadPath">{row.landingPath || (row.channelBucket === 'gbp' ? 'Direct GBP call' : '—')}</td>
                        <td><Outcome lead={row} /></td><td>{row.phoneName || '—'}</td>
                    </tr>;
                })}</tbody>
            </table>
        </div> : <p className="empty">{recent.length ? 'No leads match these filters.' : 'No SEO leads in this period.'}</p>}
    </article>;
}

export function Leads({ clientId, span }: { clientId: string; span: DateSpan }) {
    const { data, failed, refresh } = useLeads<LeadsReport>(clientId, span);
    return <div className="seoLeads">
        <div className="leadTools">
            <h2>Organic &amp; GBP Leads</h2>
            {data && <SyncHealth data={data} clientId={clientId} refresh={refresh} />}
        </div>
        {failed ? <div role="alert" className="leadNotice">Unable to load SEO leads. <button onClick={refresh}>Retry</button></div>
            : !data && <p role="status" className="muted">Loading SEO leads…</p>}
        {data && data.end >= data.start && <p className="muted">
            {formatDayWithYear(data.start)} – {formatDayWithYear(data.end)} PT
            {data.omittedIncompleteToday && ' · Incomplete Pacific day omitted'}
            {data.isWindowCovered && (data.isPriorWindowCovered
                ? ' · Compared with ' + formatDayWithYear(data.priorStart) + ' – ' + formatDayWithYear(data.priorEnd)
                : ' · Previous period unavailable')}
        </p>}
        <Kpis data={data} />
        {data?.kpis && <>
            <p className="muted">Answer and missed rates exclude unknown outcomes. Qualified calls are answered calls of at least 60 seconds, as a share of all calls.</p>
            <Trend trend={data.trend} />
            <LeadPages clientId={clientId} data={data} />
            <Recent recent={data.recent} />
        </>}
    </div>;
}

export function CustomLeadDates({ span, apply }: { span: DateSpan; apply: (span: DateSpan) => void }) {
    const [start, setStart] = useState(span.start);
    const [end, setEnd] = useState(span.end);
    const tooLong = inclusiveDays(start, end) > LOOKBACK_DAYS;
    return <form className="leadTools leadDates" onSubmit={event => {
        event.preventDefault();
        if (!tooLong) apply({ start, end });
    }}>
        <label>Start <input type="date" required value={start} max={end} onChange={event => setStart(event.target.value)} /></label>
        <label>End <input type="date" required min={start} max={calendarSpan(1).end} value={end} onChange={event => setEnd(event.target.value)} /></label>
        <button type="submit" className="action" disabled={tooLong}>Apply dates</button>
        {tooLong && <span role="alert">Select at most {LOOKBACK_DAYS} days.</span>}
    </form>;
}
