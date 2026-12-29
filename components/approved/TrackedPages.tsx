'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { NewPagesPreview } from './NewPagesPreview';
import { completeCalendarLeadDates, whatConvertsWindowTotal, type TrackedWhatConverts } from '@/lib/search-reporting/tracked-pages-whatconverts';
import { ptToday } from '@/lib/sync/months';
import type { TrackedSales } from '@/lib/search-reporting/tracked-pages-load';
import { ga4WindowTotal, type Ga4DailyRow } from '@/lib/search-reporting/tracked-pages-ga4';
import type { TrackedQueriesPayload } from '@/lib/search-reporting/tracked-pages-queries';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TrackedPageVerdict } from '@/lib/search-reporting/tracked-pages-verdict';
import { normalizeResultUrl } from '@/lib/search-reporting/result-url';
import {
    CALENDAR_WINDOWS,
    MEASUREMENT_WINDOWS,
    PAGE_TYPES,
    beforeAfterWindows,
    comparisonOffsets,
    coverageLabel,
    eachDate,
    launchWindow,
    metricLift,
    pageKeyOnDomain,
    positionChange,
    windowTotals,
    type TrackedDailyRow,
    type TrackingMode,
} from '@/lib/search-reporting/tracked-pages';

type Page = { page_key:string; title:string; page_type:string; tracking_mode?:TrackingMode; event_date?:string|null; launch_date?:string|null };
type Deliverable = { id:string; title:string; published_url:string; delivered_on:string|null; subtype?:string|null };
type Inventory = {
    newPagePreviewEnabled?: boolean;
    domain:string|null;
    domainNeeded?:boolean;
    views:{name:string;page_keys:string[];page_type:string|null}[];
    tracked:Page[];
    published:Deliverable[];
    results:{connected:boolean; byId:Record<string, unknown>; daily?:Record<string, TrackedDailyRow[]>; sales?:TrackedSales; ga4Daily?:Record<string, Ga4DailyRow[]>; whatConverts?:TrackedWhatConverts; verdicts?:Record<string, TrackedPageVerdict>};
    canEdit:boolean;
};
const leadTitle = 'WhatConverts calls and forms from organic search landing on this page (GBP excluded). A dash means the full period is unavailable.';
function metricTitle(label: string) {
    if (label === 'Purchases' || label === 'Revenue ($)') return 'GA4 earned SEO purchases and revenue on complete Pacific days in this window';
    if (label === 'Key events') return 'GA4 key events from organic search landing sessions';
    if (label === 'Calls' || label === 'Forms') return leadTitle;
}
function qualifiedTitle(...values: (number | null)[]) {
    return leadTitle + ' Qualified calls (answered, 60s+) · ' + values.map(number).join(' → ');
}
function calendarLeadTitle(dates: string[], qualified: number | null, omittedIncompleteDay: boolean) {
    const counted = dates.length
        ? 'Counting ' + dates[0] + ' through ' + dates[dates.length - 1] + '.'
        : 'No complete covered dates in this calendar window.';
    const omitted = omittedIncompleteDay ? ' Incomplete Pacific day omitted.' : '';
    return leadTitle + ' ' + counted + omitted + ' Qualified calls (answered, 60s+) · ' + number(qualified);
}
const colors = ['var(--ops-link)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];
const number = (value:number|null) => value == null ? '—' : value.toLocaleString();
type Point = {x:string|number; [key:string]:string|number|null};

const verdictStyles = {
    'Win': 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    'Needs CTR fix': 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    'Flat': 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
    'Too early': 'bg-muted text-muted-foreground',
};

function VerdictPill({ result }: { result?: TrackedPageVerdict }) {
    const { verdict, checkpoint, reason } = result ?? {
        verdict: 'Too early', checkpoint: null, reason: 'Waiting for Search Console history.',
    };
    const label = verdict + (checkpoint ? ' · ' + checkpoint + 'd' : '');
    return <span className={'inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ' + verdictStyles[verdict]}
        title={label + ' — ' + reason} aria-label={label + ' — ' + reason}>{label}</span>;
}

function Chart({points, lines, dayZero}: {points:Point[]; lines:string[]; dayZero?:boolean}) {
    if (!points.some(p => lines.some((_, i) => typeof p['y'+i] === 'number'))) return <p>Waiting for Search Console data.</p>;
    return <div className="h-52 w-full min-w-0"><ResponsiveContainer width="100%" height="100%">
        <LineChart data={points}><CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="x" minTickGap={36}/><YAxis allowDecimals={false} width={38}/><Tooltip contentStyle={{background:'var(--card)',color:'var(--foreground)'}}/>
            {dayZero && <ReferenceLine x={0} stroke="var(--foreground)" strokeDasharray="4 4" label="Day 0"/>}
            {lines.map((name,i) => <Line key={i} name={name} dataKey={'y'+i} stroke={colors[i]} strokeWidth={2} dot={false} isAnimationActive={false}/>)}
        </LineChart></ResponsiveContainer></div>;
}

function dailyMap<T extends { date: string }>(rows:T[]|undefined, mode:TrackingMode, eventDate:string|null) {
    const daily = new Map<string, T>();
    for (const row of rows ?? []) {
        if (mode === 'launch' && eventDate && row.date < eventDate) continue;
        daily.set(row.date, row);
    }
    return daily;
}

function UntrackButton({ title, busy, onConfirm }: { title: string; busy: boolean; onConfirm: () => void }) {
    const [confirming, setConfirming] = useState(false);
    return <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} aria-label={(confirming ? 'Cancel untrack ' : 'Stop tracking ') + title}
            onClick={() => setConfirming(!confirming)}>{confirming ? 'Cancel' : 'Untrack'}</button>
        {confirming && <button type="button" className="action whitespace-nowrap text-destructive" disabled={busy}
            aria-label={'Confirm untrack ' + title} onClick={() => {
                setConfirming(false);
                onConfirm();
            }}>Confirm untrack</button>}
    </div>;
}

const positionText = (value: number | null) => value == null ? '—' : value.toFixed(1);
const ctrText = (value: number | null) => value == null ? '—' : (100 * value).toFixed(2) + '%';

function QueryMetric({ pre, post, delta, format = number, percentage = false }: {
    pre: number | null;
    post: number | null;
    delta: number | null;
    format?: (value: number | null) => string;
    percentage?: boolean;
}) {
    return <td className="whitespace-nowrap p-2">
        {format(pre)} → {format(post)}
        <small className="block text-muted-foreground">{delta == null ? '—' :
            (delta > 0 ? '+' : '') + (percentage ? (delta * 100).toFixed(2) + ' pp' : number(delta))}</small>
    </td>;
}

function QueryResults({ payload, mode, daily, title }: {
    payload: TrackedQueriesPayload;
    mode: TrackingMode;
    daily: TrackedDailyRow[];
    title: string;
}) {
    const { queries, totals, windows } = payload;
    // The inventory chart hides pre-launch days. Use the raw history for the prior comparison.
    const history = new Map(daily.map(row => [row.date, row]));
    const pre = windowTotals(history, eachDate(windows.preStart, windows.preEnd));
    const post = windowTotals(history, eachDate(windows.postStart, windows.postEnd));
    const pageLift = positionChange(pre.position, post.position);
    const belowPage = (period: 'pre' | 'post', page: typeof pre) =>
        totals[period].clicks < (page.clicks ?? 0) || totals[period].impressions < (page.impressions ?? 0);
    return <>
        <p className="text-muted-foreground">
            {mode === 'optimization' ? 'Before edit' : 'Prior window'} ({windows.preStart} – {windows.preEnd}) →{' '}
            {mode === 'optimization' ? 'After edit' : 'From launch'} ({windows.postStart} – {windows.postEnd})
        </p>
        <p>Page avg. position <strong>{positionText(pre.position)} → {positionText(post.position)}</strong> · {pageLift.label}</p>
        {queries.length ? <table className="w-full text-right tabular-nums" aria-label={'Top queries for ' + title}>
            <thead><tr>
                <th scope="col" className="p-2 text-left">Query</th>
                {['Clicks', 'Impressions', 'CTR', 'Avg. position', 'Position lift'].map(label =>
                    <th scope="col" key={label} className="p-2">{label}</th>)}
            </tr></thead>
            <tbody>{queries.map(({ query, pre, post, delta }) => <tr key={query} className="border-t">
                <th scope="row" className="max-w-xs break-words p-2 text-left font-medium">{query}</th>
                <QueryMetric pre={pre?.clicks ?? null} post={post?.clicks ?? null} delta={delta.clicks}/>
                <QueryMetric pre={pre?.impressions ?? null} post={post?.impressions ?? null} delta={delta.impressions}/>
                <QueryMetric pre={pre?.ctr ?? null} post={post?.ctr ?? null} delta={delta.ctr} format={ctrText} percentage/>
                <td className="whitespace-nowrap p-2">{positionText(pre?.position ?? null)} → {positionText(post?.position ?? null)}</td>
                <td className="whitespace-nowrap p-2">{positionChange(pre?.position ?? null, post?.position ?? null).label}</td>
            </tr>)}</tbody>
        </table> : <p role="status">No query data yet for this window.</p>}
        {(belowPage('pre', pre) || belowPage('post', post)) &&
            <small className="text-muted-foreground">Query totals are lower than page totals. Search Console omits anonymized queries.</small>}
    </>;
}

type QueryState = 'loading' | 'error' | TrackedQueriesPayload;

export function TrackedPages({clientId}:{clientId:string}) {
    const url = '/api/search-reporting/tracked-pages?clientId='+encodeURIComponent(clientId);
    const [data,setData] = useState<Inventory>();
    const [attempt,retry] = useState(0);
    const [error,setError] = useState('');
    const [busy,setBusy] = useState(false);
    const [picker,setPicker] = useState(false);
    const [query,setQuery] = useState('');
    const [type,setType] = useState('All pages');
    const [selected,select] = useState<string[]>([]);
    const [compare,setCompare] = useState(false);
    const [windowDays,setWindowDays] = useState(28);
    const [launchDays,setLaunchDays] = useState(60);
    const [offset,setOffset] = useState(0);
    const [view,setView] = useState('');
    const [viewName,setViewName] = useState('');
    const [naming,setNaming] = useState(false);
    const [sort,setSort] = useState('Clicks');
    const [editing,setEditing] = useState<string|null>(null);
    const [panels, setPanels] = useState<Record<string, { open: boolean; days: number }>>({});
    const [queryCache, setQueryCache] = useState<Record<string, QueryState>>({});
    const dateInput = useRef<HTMLInputElement>(null);
    const [manualUrl,setManualUrl] = useState('');
    const [manualTitle,setManualTitle] = useState('');
    const [manualType,setManualType] = useState('Other');
    const [manualMode,setManualMode] = useState<TrackingMode>('optimization');
    const [manualDate,setManualDate] = useState('');
    const [drafts,setDrafts] = useState<Record<string,{mode:TrackingMode;date:string}>>({});
    useEffect(() => {
        const controller = new AbortController();
        setError('');
        fetch(url,{signal:controller.signal,cache:'no-store',redirect:'error'}).then(async response => {
            if (!response.ok) throw Error();
            const payload = await response.json();
            if (!Array.isArray(payload.tracked) || !Array.isArray(payload.published) || !payload.results?.byId) throw Error();
            if (!controller.signal.aborted) setData(payload);
        }).catch(()=>{if (!controller.signal.aborted) setError('Could not load tracked pages.');});
        return () => controller.abort();
    },[attempt,url]);
    async function update(body:Record<string, unknown>) {
        setBusy(true);
        try {
            const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'});
            if (response.status === 409) {setError('A saved view already has that name.');return;}
            if (response.status === 422) {setError(data?.domainNeeded ? 'Client domain needed' : 'Could not update tracking.');return;}
            if (!response.ok) throw Error();
            if (body.action === 'save') {setView(String(body.name).trim());setNaming(false);setViewName('');}
            if (body.action === 'remove') select(old=>old.filter(key=>key!==body.key));
            if (body.action === 'set_date') setEditing(null);
            retry(n=>n+1);
        } catch {setError('Could not update tracking.');}
        finally {setBusy(false);}
    }
    async function loadQueries(request: string) {
        if (queryCache[request] && queryCache[request] !== 'error') return;
        setQueryCache(cache => ({ ...cache, [request]: 'loading' }));
        try {
            const response = await fetch(request, { cache: 'no-store', redirect: 'error' });
            if (!response.ok) throw Error();
            const payload: TrackedQueriesPayload = await response.json();
            if (!Array.isArray(payload.queries) || !payload.windows || !payload.totals) throw Error();
            setQueryCache(cache => ({ ...cache, [request]: payload }));
        } catch {
            setQueryCache(cache => ({ ...cache, [request]: 'error' }));
        }
    }
    if (error) return <article className="trackedPages" role="alert">{error} <button onClick={()=>retry(n=>n+1)}>Try again</button></article>;
    if (!data) return <article className="trackedPages" role="status">Loading tracked pages…</article>;
    const today = new Date().toISOString().slice(0,10);
    const wc = data.results.whatConverts;
    const covered = new Set(wc?.syncStatus === 'ok' ? wc.coveredDates : []);
    const pacificToday = ptToday(new Date());
    const syncWarning = wc?.syncStatus === 'invalid_profile_410' ? 'WhatConverts profile invalid or unavailable (410)'
        : wc?.syncStatus === 'error' ? 'WhatConverts sync failed' : null;
    const badge = syncWarning && <span role="status" title="Check the WhatConverts mapping in client integrations."
        className="inline-flex rounded-full bg-amber-500/15 px-2 py-1 text-xs text-amber-800 dark:text-amber-300">{syncWarning}</span>;
    const period = eachDate(
        new Date(Date.parse(today+'T12:00:00Z') - (windowDays-1)*86400000).toISOString().slice(0,10),
        today,
    );
    const leadPeriod = completeCalendarLeadDates(period, covered, pacificToday);
    const omittedIncompleteDay = leadPeriod.length < period.length;
    const rows = data.tracked.map(page=>{
        const record = data.published.find(d=>normalizeResultUrl(d.published_url)===page.page_key && d.delivered_on);
        const mode:TrackingMode = page.tracking_mode === 'optimization' ? 'optimization' : 'launch';
        const eventDate = (mode === 'optimization'
            ? (page.event_date?.slice(0,10) ?? page.launch_date?.slice(0,10))
            : (page.launch_date?.slice(0,10) ?? page.event_date?.slice(0,10)))
            ?? record?.delivered_on?.slice(0,10) ?? null;
        const daily = dailyMap(data.results.daily?.[page.page_key], mode, eventDate);
        const ga4 = dailyMap(data.results.ga4Daily?.[page.page_key], mode, eventDate);
        const sales = dailyMap(data.results.sales?.[page.page_key], mode, eventDate);
        const purchases = period.reduce((sum, date) => sum + (sales.get(date)?.purchases ?? 0), 0);
        const revenue = period.reduce((sum, date) => sum + (sales.get(date)?.revenue ?? 0), 0);
        const leadRows = wc?.daily[page.page_key];
        const leads = leadRows && dailyMap(leadRows, mode, eventDate);
        const totals = (dates: string[]) => {
            const counts = whatConvertsWindowTotal(leads, covered, dates);
            return {
                ...windowTotals(daily, dates),
                keyEvents: ga4WindowTotal(ga4, dates),
                calls: counts?.calls ?? null,
                qualifiedCalls: counts?.qualifiedCalls ?? null,
                forms: counts?.forms ?? null,
            };
        };
        const calendarLeads = whatConvertsWindowTotal(leads, covered, leadPeriod);
        return {...page, mode, eventDate, purchases, revenue, customDate:page.launch_date?.slice(0,10) ?? page.event_date?.slice(0,10) ?? null, daily, totals, ...totals(period),
            calls: calendarLeads?.calls ?? null, qualifiedCalls: calendarLeads?.qualifiedCalls ?? null, forms: calendarLeads?.forms ?? null};
    });
    const saved = data.views.find(v=>v.name===view);
    const extraTypes = [...new Set(rows.map(r=>r.page_type))].filter(item=>!(PAGE_TYPES as readonly string[]).includes(item));
    const chipTypes = ['All pages', ...PAGE_TYPES.filter(item=>rows.some(r=>r.page_type===item) || type===item), ...extraTypes];
    const filtered = rows.filter(r=>(!saved?.page_keys.length || saved.page_keys.includes(r.page_key)) && (type==='All pages'||r.page_type===type) &&
        (r.title+' '+r.page_key).toLowerCase().includes(query.toLowerCase())).sort((a,b)=>sort==='Page' ? a.title.localeCompare(b.title) :
            sort==='Published' ? (b.eventDate??'').localeCompare(a.eventDate??'') :
            (b[sort==='Clicks'?'clicks':'impressions']??-1)-(a[sort==='Clicks'?'clicks':'impressions']??-1));
    const showPurchases = filtered.some(row => row.purchases > 0);
    const showRevenue = filtered.some(row => row.revenue > 0);
    const columns = ['Select','Page','Type','Mode','Date','Verdict','Clicks','Key events','Calls','Forms',
        ...(showPurchases ? ['Purchases'] : []), ...(showRevenue ? ['Revenue ($)'] : []), 'Impressions','Trend',''];
    const chosen = rows.filter(r=>selected.includes(r.page_key));
    const candidates = data.published.filter(p=>{
        const key = normalizeResultUrl(p.published_url);
        return !!key && (!data.domain || pageKeyOnDomain(key, data.domain)) &&
            !rows.some(r=>r.page_key===key);
    });
    const comparingBeforeAfter = chosen.some(r=>r.mode==='optimization');
    if (compare) {
        if (comparingBeforeAfter) {
            const points = comparisonOffsets(launchDays).map(offsetDay=>{
                const point:Point={x:offsetDay};
                chosen.forEach((r,j)=>{
                    if (!r.eventDate) { point['y'+j]=null; return; }
                    const date = new Date(Date.parse(r.eventDate+'T12:00:00Z') + offsetDay*86400000).toISOString().slice(0,10);
                    point['y'+j]=r.daily.get(date)?.clicks ?? null;
                });
                return point;
            });
            return <article className="trackedPages space-y-5"><button className="action" onClick={()=>setCompare(false)}>← Tracked pages</button>
                <h2>Before vs after</h2>{badge}<label>Measurement window <select value={launchDays} onChange={e=>setLaunchDays(+e.target.value)}>
                    {MEASUREMENT_WINDOWS.map(n=><option key={n} value={n}>{n} days</option>)}</select></label>
                <div className="grid gap-3 sm:grid-cols-2">{chosen.map((r,i)=>{
                    const windows = r.eventDate ? beforeAfterWindows(r.eventDate, launchDays) : null;
                    const pre = r.totals(windows ? eachDate(windows.preStart, windows.preEnd) : []);
                    const post = r.totals(windows ? eachDate(windows.postStart, windows.postEnd) : []);
                    const clicks = metricLift(pre.clicks, post.clicks);
                    const keyEvents = metricLift(pre.keyEvents, post.keyEvents);
                    const impressions = metricLift(pre.impressions, post.impressions);
                    const position = positionChange(pre.position, post.position);
                    return <section key={r.page_key} className="rounded-xl border bg-card p-4"><small>{r.page_type} · {r.mode}</small>
                        <h3 style={{color:colors[i]}}>{r.title}</h3><a className="break-all" href={'https://'+r.page_key}>{r.page_key}</a>
                        <p>{r.eventDate ? 'Edited '+r.eventDate : 'Add the shipped or edit date.'}</p>
                        <p>GSC coverage · Pre-edit {coverageLabel(pre.presentDays, pre.expectedDays)} · Post-edit {coverageLabel(post.presentDays, post.expectedDays)}</p>
                        <dl className="mt-3 grid grid-cols-2 gap-2">
                            <div><dt>Clicks</dt><dd className="text-xl font-semibold">{number(pre.clicks)} → {number(post.clicks)}</dd><small>{clicks.label}</small></div>
                            <div><dt title={metricTitle('Key events')}>Key events</dt><dd className="text-xl font-semibold">{number(pre.keyEvents)} → {number(post.keyEvents)}</dd><small>{keyEvents.label}</small></div>
                            <div><dt title={leadTitle}>Calls</dt><dd title={qualifiedTitle(pre.qualifiedCalls, post.qualifiedCalls)} className="text-xl font-semibold">{number(pre.calls)} → {number(post.calls)}</dd><small>{metricLift(pre.calls, post.calls).label}</small></div>
                            <div><dt title={leadTitle}>Forms</dt><dd className="text-xl font-semibold">{number(pre.forms)} → {number(post.forms)}</dd><small>{metricLift(pre.forms, post.forms).label}</small></div>
                            <div><dt>Impressions</dt><dd className="text-xl font-semibold">{number(pre.impressions)} → {number(post.impressions)}</dd><small>{impressions.label}</small></div>
                            <div><dt>Avg. position</dt><dd className="text-xl font-semibold">{pre.position==null?'—':pre.position.toFixed(1)} → {post.position==null?'—':post.position.toFixed(1)}</dd><small>{position.label}</small></div>
                        </dl></section>;
                })}</div><h3>Organic clicks by day from the edit date</h3><Chart points={points} lines={chosen.map(r=>r.title)} dayZero/>
                <small>Google Search Console · Day 0 is the edit date and belongs to the post-edit window. Gaps indicate unavailable data.</small></article>;
        }
        const points = Array.from({length:launchDays},(_,i)=>{
            const point:Point={x:i+1};
            chosen.forEach((r,j)=>{
                point['y'+j]=r.eventDate ? r.daily.get(new Date(Date.parse(r.eventDate+'T12:00:00Z')+i*86400000).toISOString().slice(0,10))?.clicks ?? null : null;
            });
            return point;
        });
        return <article className="trackedPages space-y-5"><button className="action" onClick={()=>setCompare(false)}>← Tracked pages</button>
            <h2>Compare pages from launch</h2>{badge}<label>Measurement window <select value={launchDays} onChange={e=>setLaunchDays(+e.target.value)}>
                {MEASUREMENT_WINDOWS.map(n=><option key={n} value={n}>First {n} days</option>)}</select></label>
            <div className="grid gap-3 sm:grid-cols-2">{chosen.map((r,i)=>{
                const window = r.eventDate ? launchWindow(r.eventDate, launchDays) : null;
                const totals = r.totals(window ? eachDate(window.start, window.end) : []);
                return <section key={r.page_key} className="rounded-xl border bg-card p-4"><small>{r.page_type}</small>
                    <h3 style={{color:colors[i]}}>{r.title}</h3><a className="break-all" href={'https://'+r.page_key}>{r.page_key}</a>
                    <p>{r.eventDate ? 'Published '+r.eventDate : 'Add the launch date to the published deliverable.'}</p>
                    {!totals.complete && totals.expectedDays > 0 && <p>GSC coverage · {coverageLabel(totals.presentDays, totals.expectedDays)}</p>}
                    <dl className="mt-3 grid grid-cols-2 gap-2">{[['Clicks',number(totals.clicks)],['Key events',number(totals.keyEvents)],
                        ['Calls',number(totals.calls)],['Forms',number(totals.forms)],['Impressions',number(totals.impressions)],
                        ['Avg. position',totals.position!=null?totals.position.toFixed(1):'—']].map(([label,value])=>
                        <div key={label}><dt title={metricTitle(label)}>{label}</dt><dd title={label === 'Calls' ? qualifiedTitle(totals.qualifiedCalls) : undefined} className="text-xl font-semibold">{value}</dd></div>)}</dl></section>;
            })}</div><h3>Organic clicks by day since launch</h3><Chart points={points} lines={chosen.map(r=>r.title)}/>
            <small>Google Search Console · Gaps indicate unavailable data.</small></article>;
    }
    const visibleOffset=Math.min(offset,Math.max(0,Math.floor((filtered.length-1)/20)*20));
    return <article className="trackedPages space-y-4"><header className="flex flex-wrap items-center justify-between gap-2"><h2>Tracked pages</h2>{badge}
        {data.canEdit && <button className="action primary" onClick={()=>setPicker(!picker)} aria-expanded={picker}>Track pages</button>}</header>
        {data.domainNeeded && <p role="status">Client domain needed</p>}
        {picker && <section className="rounded-lg border p-3 space-y-4"><h3>Published deliverables</h3>
            {candidates.length ? candidates.map(p=>{
                const draft = drafts[p.id] ?? {mode:'launch' as TrackingMode, date:p.delivered_on?.slice(0,10) ?? ''};
                return <form key={p.id} className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();
                    void update({action:'add',id:p.id,trackingMode:draft.mode,eventDate:draft.date||undefined});
                }}>
                    <span>{p.title}</span>
                    <label>Mode <select value={draft.mode} onChange={e=>setDrafts(old=>({...old,[p.id]:{...draft,mode:e.target.value as TrackingMode}}))}>
                        <option value="launch">Launch</option><option value="optimization">Before vs after</option></select></label>
                    <label>Shipped / edit date <input type="date" value={draft.date} onChange={e=>setDrafts(old=>({...old,[p.id]:{...draft,date:e.target.value}}))}/></label>
                    <button disabled={busy || data.domainNeeded} className="action">Track {p.title}</button>
                </form>;
            }) : <p>No additional published URLs available.</p>}
            <h3>Existing live URL</h3>
            <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();
                void update({action:'add-url',url:manualUrl,title:manualTitle,pageType:manualType,trackingMode:manualMode,eventDate:manualDate});
            }}>
                <label>URL <input value={manualUrl} onChange={e=>setManualUrl(e.target.value)} placeholder="https://www.example.com/page"/></label>
                <label>Title <input value={manualTitle} onChange={e=>setManualTitle(e.target.value)}/></label>
                <label>Page type <select value={manualType} onChange={e=>setManualType(e.target.value)}>{PAGE_TYPES.map(item=><option key={item}>{item}</option>)}</select></label>
                <label>Mode <select value={manualMode} onChange={e=>setManualMode(e.target.value as TrackingMode)}>
                    <option value="optimization">Before vs after</option><option value="launch">Launch</option></select></label>
                <label>Shipped / edit date <input type="date" value={manualDate} onChange={e=>setManualDate(e.target.value)}/></label>
                <button disabled={busy || data.domainNeeded} className="action">Track URL</button>
            </form></section>}
        <div className="flex flex-wrap gap-2">{chipTypes.map(t=>
            <button className="action" key={t} aria-pressed={t===type} onClick={()=>{setType(t);setOffset(0);}}>{t} · {t==='All pages'?rows.length:rows.filter(r=>r.page_type===t).length}</button>)}</div>
        <div className="flex justify-between"><h3>Organic clicks</h3><select aria-label="Calendar window" value={windowDays} onChange={e=>setWindowDays(+e.target.value)}>
            {CALENDAR_WINDOWS.map(n=><option key={n} value={n}>Last {n} days</option>)}</select></div>
        {data.results.connected ? <Chart lines={['Organic clicks']} points={period.map(date=>{
            const available=filtered.flatMap(r=>r.daily.get(date)??[]);
            return {x:date.slice(5),y0:available.length?available.reduce((s,d)=>s+d.clicks,0):null};
        })}/> : <p>Connect Search Console to see performance.</p>}
        <div className="trackedToolbar flex flex-wrap items-center gap-2"><input className="h-10 w-auto min-w-40 max-w-xs flex-1 px-3" aria-label="Search pages" placeholder="Search pages" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}}/>
            <select className="h-10 w-auto shrink-0 whitespace-nowrap py-0 pl-3 pr-8" aria-label="Saved views" value={view} onChange={e=>{
                const v=data.views.find(item=>item.name===e.target.value);
                setView(e.target.value);setType(v?.page_type??'All pages');setOffset(0);select([]);setQuery('');
            }}><option value="">Saved views</option>{data.views.map(v=><option key={v.name}>{v.name}</option>)}</select>
            {data.canEdit && <button className="action shrink-0 whitespace-nowrap" onClick={()=>setNaming(!naming)}>Save view</button>}
            <select className="h-10 w-auto shrink-0 whitespace-nowrap py-0 pl-3 pr-8" aria-label="Sort by" value={sort} onChange={e=>setSort(e.target.value)}>{['Clicks','Impressions','Page','Published'].map(s=><option key={s}>{s}</option>)}</select></div>
        {naming && <form onSubmit={e=>{e.preventDefault();void update({action:'save',name:viewName,keys:selected,type});}}>
            <label>Team view name <input value={viewName} maxLength={80} onChange={e=>setViewName(e.target.value)}/></label>
            <button className="action" disabled={!viewName.trim()||busy}>Save {selected.length ? 'selected pages' : 'page type filter'}</button></form>}
        <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{columns.map(label=><th key={label} title={metricTitle(label)} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{filtered.slice(visibleOffset,visibleOffset+20).map(r => {
                const params = new URLSearchParams({ clientId, key: r.page_key, mode: r.mode, date: r.eventDate ?? '' });
                const panelKey = params.toString();
                const { open, days } = panels[panelKey] ?? { open: false, days: launchDays };
                const queryUrl = (window: number) => '/api/search-reporting/tracked-pages/queries?' + panelKey + '&window=' + window;
                const result = queryCache[queryUrl(days)];
                function toggleQueries(expand: boolean, window: number) {
                    setPanels(old => ({ ...old, [panelKey]: { open: expand, days: window } }));
                    if (expand && r.eventDate && data?.results.connected) void loadQueries(queryUrl(window));
                }
                return <Fragment key={panelKey}><tr className="border-t"><td className="p-2 text-center align-middle"><input type="checkbox" className="mx-auto block h-4 w-4 shrink-0 rounded-sm border p-0 accent-[var(--brand)]" aria-label={'Compare '+r.title}
                checked={selected.includes(r.page_key)} disabled={selected.length>=4 && !selected.includes(r.page_key)}
                onChange={e=>select(e.target.checked?[...selected,r.page_key]:selected.filter(key=>key!==r.page_key))}/></td>
                <td className="p-2"><strong>{r.title}</strong><br/><a href={'https://'+r.page_key}>/{r.page_key.split('/').slice(1).join('/')}</a>
                    <button type="button" className="mt-1 flex items-center gap-1 whitespace-nowrap text-sm text-[var(--ops-link)]"
                        aria-expanded={open} aria-label={'Top queries for ' + r.title} onClick={() => toggleQueries(!open, days)}>
                        {open ? <ChevronDown size={14} aria-hidden/> : <ChevronRight size={14} aria-hidden/>}Top queries
                    </button></td>
                <td>{data.canEdit ? <select aria-label={'Page type for '+r.title} value={r.page_type} disabled={busy}
                    onChange={e=>void update({action:'edit',key:r.page_key,pageType:e.target.value})}>
                    {!(PAGE_TYPES as readonly string[]).includes(r.page_type) && <option>{r.page_type}</option>}
                    {PAGE_TYPES.map(item=><option key={item}>{item}</option>)}</select> : r.page_type}</td>
                <td>{data.canEdit ? <select aria-label={'Tracking mode for '+r.title} value={r.mode} disabled={busy}
                    onChange={e=>void update({action:'edit',key:r.page_key,trackingMode:e.target.value,eventDate:r.eventDate})}>
                    <option value="launch">Launch</option><option value="optimization">Before vs after</option></select> : (r.mode==='optimization'?'Before vs after':'Launch')}</td>
                <td className="p-2 align-middle">{editing===r.page_key ? <span className="inline-flex flex-wrap items-center gap-1"><input ref={dateInput} type="date" aria-label={'Launch date for '+r.title} className="h-8 w-auto px-2" defaultValue={r.eventDate??''}/><button type="button" className="action" disabled={busy} onClick={()=>{const launchDate=dateInput.current?.value??''; if(/^\d{4}-\d{2}-\d{2}$/.test(launchDate)) void update({action:'set_date',key:r.page_key,launchDate});}}>Save</button><button type="button" className="action" disabled={busy} onClick={()=>setEditing(null)}>Cancel</button>{r.customDate && <button type="button" className="action" disabled={busy} onClick={()=>void update({action:'set_date',key:r.page_key,launchDate:null})}>Clear</button>}</span> : data.canEdit ? <button type="button" className="text-left" onClick={()=>setEditing(r.page_key)}>{r.eventDate??'Set date'}</button> : (r.eventDate??'Launch date needed')}</td>
                <td className="p-2"><VerdictPill result={data.results.verdicts?.[r.page_key]}/></td>
                <td>{number(r.clicks)}</td><td>{number(r.keyEvents)}</td>
                <td title={calendarLeadTitle(leadPeriod, r.qualifiedCalls, omittedIncompleteDay)}>{number(r.calls)}</td>
                <td title={calendarLeadTitle(leadPeriod, r.qualifiedCalls, omittedIncompleteDay)}>{number(r.forms)}</td>
                {showPurchases && <td>{r.purchases > 0 ? number(r.purchases) : '—'}</td>}
                {showRevenue && <td>{r.revenue > 0 ? r.revenue.toLocaleString('en-US', {style:'currency', currency:'USD'}) : '—'}</td>}
                <td>{number(r.impressions)}</td><td>{(() => {
                    if (r.clicks == null) return '—';
                    const priorStart = new Date(Date.parse(today+'T12:00:00Z') - (2*windowDays-1)*86400000).toISOString().slice(0,10);
                    const priorEnd = new Date(Date.parse(today+'T12:00:00Z') - windowDays*86400000).toISOString().slice(0,10);
                    const prior=r.totals(eachDate(priorStart, priorEnd)).clicks;
                    if (!prior) return '—';
                    const delta=Math.round(100*(r.clicks-prior)/prior);
                    return (delta>0?'+':'')+delta+'%';
                })()}</td>
                <td>{data.canEdit && <UntrackButton busy={busy} title={r.title} onConfirm={() => void update({ action: 'remove', key: r.page_key })}/>}</td></tr>
                {open && <tr><td colSpan={columns.length} className="bg-muted/40 p-4 text-sm">
                    <section className="space-y-2" aria-label={'Query breakdown for ' + r.title}>
                        <header className="flex flex-wrap items-center justify-between gap-2">
                            <h3>Top queries · {r.title}</h3>
                            <label>Measurement window <select value={days} aria-label={'Query window for ' + r.title}
                                onChange={event => toggleQueries(true, Number(event.target.value))}>
                                {MEASUREMENT_WINDOWS.map(n => <option key={n} value={n}>{n} days</option>)}
                            </select></label>
                        </header>
                        {!data.results.connected ? <p>Connect Search Console to see queries.</p>
                            : !r.eventDate ? <p>Add a {r.mode === 'launch' ? 'launch' : 'shipped or edit'} date to see queries.</p>
                            : result === 'error' ? <p role="alert">Could not load queries. <button type="button" className="action"
                                aria-label={'Retry queries for ' + r.title} onClick={() => void loadQueries(queryUrl(days))}>Try again</button></p>
                            : !result || result === 'loading' ? <p role="status">Loading queries…</p>
                            : <QueryResults payload={result} mode={r.mode} daily={data.results.daily?.[r.page_key] ?? []} title={r.title}/>}
                    </section>
                </td></tr>}
                </Fragment>;
            })}</tbody></table></div>
        {!filtered.length && <p>No matching tracked pages.</p>}
        <footer className="flex flex-wrap items-center gap-3"><button className="action primary" disabled={chosen.length<1 || (chosen.length<2 && !comparingBeforeAfter)} onClick={()=>setCompare(true)}>
            {comparingBeforeAfter ? `Before vs after (${chosen.length})` : `Compare pages (${chosen.length})`}</button>
            {!!selected.length && <button onClick={()=>select([])}>Clear</button>}
            {filtered.length>20 && <><button disabled={!visibleOffset} onClick={()=>setOffset(visibleOffset-20)}>Previous</button>
                <span>{visibleOffset+1}–{Math.min(visibleOffset+20,filtered.length)} of {filtered.length}</span>
                <button disabled={visibleOffset+20>=filtered.length} onClick={()=>setOffset(visibleOffset+20)}>Next</button></>}</footer>
        {data.newPagePreviewEnabled && <NewPagesPreview key={clientId + ':' + data.tracked.length} clientId={clientId}/>}
    </article>;
}
