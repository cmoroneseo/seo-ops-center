'use client';

import { useEffect, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { normalizeResultUrl } from '@/lib/search-reporting/result-url';
import type { UrlResultsPayload } from '@/lib/search-reporting/url-results-load';

type Page = { page_key:string; title:string; page_type:string; launch_date?:string|null };
type Deliverable = { id:string; title:string; published_url:string; delivered_on:string|null };
type Inventory = { views:{name:string;page_keys:string[];page_type:string|null}[]; tracked:Page[]; published:Deliverable[]; results:UrlResultsPayload; canEdit:boolean };
const colors = ['var(--ops-link)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];
const dayMs = 86400000;
const iso = (time:number) => new Date(time).toISOString().slice(0,10);
const number = (value:number|null) => value == null ? '—' : value.toLocaleString();
const day = (value:string|null|undefined) => value ? value.slice(0,10) : null;
type Point = {x:string|number; [key:string]:string|number|null};

function Chart({points, lines}: {points:Point[]; lines:string[]}) {
    if (!points.some(p => lines.some((_, i) => typeof p['y'+i] === 'number'))) return <p>Waiting for Search Console data.</p>;
    return <div className="h-52 w-full min-w-0"><ResponsiveContainer width="100%" height="100%">
        <LineChart data={points}><CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="x" minTickGap={36}/><YAxis allowDecimals={false} width={38}/><Tooltip contentStyle={{background:'var(--card)',color:'var(--foreground)'}}/>
            {lines.map((name,i) => <Line key={i} name={name} dataKey={'y'+i} stroke={colors[i]} strokeWidth={2} dot={false} isAnimationActive={false}/>)}
        </LineChart></ResponsiveContainer></div>;
}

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
    const dateInput = useRef<HTMLInputElement>(null);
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
    async function update(body:{action:'add';id:string}|{action:'remove';key:string}|{action:'save';name:string;keys:string[];type:string}|{action:'set_date';key:string;launchDate:string|null}) {
        setBusy(true);
        try {
            const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'});
            if (response.status === 409) {setError('A saved view already has that name.');return;}
            if (!response.ok) throw Error();
            if (body.action === 'save') {setView(body.name.trim());setNaming(false);setViewName('');}
            if (body.action === 'remove') select(old=>old.filter(key=>key!==body.key));
            if (body.action === 'set_date') setEditing(null);
            retry(n=>n+1);
        } catch {setError('Could not update tracking.');}
        finally {setBusy(false);}
    }
    if (error) return <article className="trackedPages" role="alert">{error} <button onClick={()=>retry(n=>n+1)}>Try again</button></article>;
    if (!data) return <article className="trackedPages" role="status">Loading tracked pages…</article>;
    const today = Date.parse(iso(Date.now()));
    const days = (length:number,start:number) => Array.from({length},(_,i)=>iso(start+i*dayMs));
    const period = days(windowDays,today-(windowDays-1)*dayMs);
    const rows = data.tracked.map(page=>{
        const record = data.published.find(d=>normalizeResultUrl(d.published_url)===page.page_key && d.delivered_on);
        const goLive = day(page.launch_date) ?? day(record?.delivered_on) ?? data.results.pages?.filter(p=>normalizeResultUrl(p.url)===page.page_key)
            .map(p=>p.goLive).sort()[0];
        const daily = new Map((data.results.daily?.[page.page_key] ?? []).filter(d=>goLive && d.date>=goLive).map(d=>[d.date,d]));
        function totals(dates:string[]) {
            const available = dates.flatMap(date=>daily.get(date) ?? []);
            return {clicks:available.length ? available.reduce((s,d)=>s+d.clicks,0) : null,
                impressions:available.length ? available.reduce((s,d)=>s+d.impressions,0) : null,
                position:available.reduce((s,d)=>s+d.impressions*d.position,0)/(available.reduce((s,d)=>s+d.impressions,0)||NaN)};
        }
        return {...page,goLive,customDate:day(page.launch_date),daily,totals,...totals(period)};
    });
    const saved = data.views.find(v=>v.name===view);
    const filtered = rows.filter(r=>(!saved?.page_keys.length || saved.page_keys.includes(r.page_key)) && (type==='All pages'||r.page_type===type) &&
        (r.title+' '+r.page_key).toLowerCase().includes(query.toLowerCase())).sort((a,b)=>sort==='Page' ? a.title.localeCompare(b.title) :
            sort==='Published' ? (b.goLive??'').localeCompare(a.goLive??'') :
            (b[sort==='Clicks'?'clicks':'impressions']??-1)-(a[sort==='Clicks'?'clicks':'impressions']??-1));
    const chosen = rows.filter(r=>selected.includes(r.page_key));
    const candidates = data.published.filter(p=>normalizeResultUrl(p.published_url)?.startsWith('luxurioushvacinc.com/') &&
        !rows.some(r=>r.page_key===normalizeResultUrl(p.published_url)));
    if (compare) {
        const points = Array.from({length:launchDays},(_,i)=>{
            const point:Point={x:i+1};
            chosen.forEach((r,j)=>{point['y'+j]=r.goLive ? r.daily.get(iso(Date.parse(r.goLive)+i*dayMs))?.clicks ?? null : null;});
            return point;
        });
        return <article className="trackedPages space-y-5"><button className="action" onClick={()=>setCompare(false)}>← Tracked pages</button>
            <h2>Compare pages from launch</h2><label>Measurement window <select value={launchDays} onChange={e=>setLaunchDays(+e.target.value)}>
                {[30,60,90].map(n=><option key={n} value={n}>First {n} days</option>)}</select></label>
            <div className="grid gap-3 sm:grid-cols-2">{chosen.map((r,i)=>{
                const totals=r.totals(r.goLive ? days(launchDays,Date.parse(r.goLive)) : []);
                return <section key={r.page_key} className="rounded-xl border bg-card p-4"><small>{r.page_type}</small>
                    <h3 style={{color:colors[i]}}>{r.title}</h3><a className="break-all" href={'https://'+r.page_key}>{r.page_key}</a>
                    <p>{r.goLive ? 'Published '+r.goLive : 'Add the launch date to the published deliverable.'}</p>
                    <dl className="mt-3 grid grid-cols-3 gap-2">{[['Clicks',number(totals.clicks)],['Impressions',number(totals.impressions)],
                        ['Avg. position',Number.isFinite(totals.position)?totals.position.toFixed(1):'—']].map(([label,value])=>
                        <div key={label}><dt>{label}</dt><dd className="text-xl font-semibold">{value}</dd></div>)}</dl></section>;
            })}</div><h3>Organic clicks by day since launch</h3><Chart points={points} lines={chosen.map(r=>r.title)}/>
            <small>Google Search Console · Gaps indicate unavailable data.</small></article>;
    }
    const visibleOffset=Math.min(offset,Math.max(0,Math.floor((filtered.length-1)/20)*20));
    return <article className="trackedPages space-y-4"><header className="flex flex-wrap items-center justify-between gap-2"><h2>Tracked pages</h2>
        {data.canEdit && <button className="action primary" onClick={()=>setPicker(!picker)} aria-expanded={picker}>Track pages</button>}</header>
        {picker && <section className="rounded-lg border p-3"><h3>Published deliverables</h3>
            {candidates.length ? candidates.map(p=><p key={p.id}><button disabled={busy} className="action" onClick={()=>update({action:'add',id:p.id})}>Track {p.title}</button></p>)
            : <p>No additional published URLs available.</p>}</section>}
        <div className="flex flex-wrap gap-2">{['All pages',...new Set(rows.map(r=>r.page_type))].map(t=>
            <button className="action" key={t} aria-pressed={t===type} onClick={()=>{setType(t);setOffset(0);}}>{t} · {t==='All pages'?rows.length:rows.filter(r=>r.page_type===t).length}</button>)}</div>
        <div className="flex justify-between"><h3>Organic clicks</h3><select aria-label="Calendar window" value={windowDays} onChange={e=>setWindowDays(+e.target.value)}>
            {[7,28,90].map(n=><option key={n} value={n}>Last {n} days</option>)}</select></div>
        {data.results.connected ? <Chart lines={['Organic clicks']} points={period.map(date=>{
            const available=filtered.flatMap(r=>r.daily.get(date)??[]);
            return {x:date.slice(5),y0:available.length?available.reduce((s,d)=>s+d.clicks,0):null};
        })}/> : <p>Connect Search Console to see performance.</p>}
        <div className="trackedToolbar flex flex-wrap items-center gap-2">
            <input className="h-10 w-auto min-w-40 max-w-xs flex-1 px-3" aria-label="Search pages" placeholder="Search pages" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}}/>
            <select className="h-10 w-auto shrink-0 whitespace-nowrap py-0 pl-3 pr-8" aria-label="Saved views" value={view} onChange={e=>{
                const v=data.views.find(item=>item.name===e.target.value);
                setView(e.target.value);setType(v?.page_type??'All pages');setOffset(0);select([]);setQuery('');
            }}><option value="">Saved views</option>{data.views.map(v=><option key={v.name}>{v.name}</option>)}</select>
            {data.canEdit && <button className="action shrink-0 whitespace-nowrap" onClick={()=>setNaming(!naming)}>Save view</button>}
            <select className="h-10 w-auto shrink-0 whitespace-nowrap py-0 pl-3 pr-8" aria-label="Sort by" value={sort} onChange={e=>setSort(e.target.value)}>{['Clicks','Impressions','Page','Published'].map(s=><option key={s}>{s}</option>)}</select></div>
        {naming && <form onSubmit={e=>{e.preventDefault();void update({action:'save',name:viewName,keys:selected,type});}}>
            <label>Team view name <input value={viewName} maxLength={80} onChange={e=>setViewName(e.target.value)}/></label>
            <button className="action" disabled={!viewName.trim()||busy}>Save {selected.length ? 'selected pages' : 'page type filter'}</button></form>}
        <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{['Select','Page','Type','Published','Clicks','Impressions','Trend',''].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{filtered.slice(visibleOffset,visibleOffset+20).map(r=><tr key={r.page_key} className="border-t"><td className="p-2 text-center align-middle"><input type="checkbox" className="mx-auto block h-4 w-4 shrink-0 rounded-sm border p-0 accent-[var(--brand)]" aria-label={'Compare '+r.title} checked={selected.includes(r.page_key)} disabled={selected.length>=4 && !selected.includes(r.page_key)} onChange={e=>select(e.target.checked?[...selected,r.page_key]:selected.filter(key=>key!==r.page_key))}/></td><td className="p-2"><strong>{r.title}</strong><br/><a href={'https://'+r.page_key}>/{r.page_key.split('/').slice(1).join('/')}</a></td><td>{r.page_type}</td><td className="p-2 align-middle">{editing===r.page_key ? <span className="inline-flex flex-wrap items-center gap-1"><input ref={dateInput} type="date" aria-label={'Launch date for '+r.title} className="h-8 w-auto px-2" defaultValue={r.goLive??''}/><button type="button" className="action" disabled={busy} onClick={()=>{const launchDate=dateInput.current?.value??''; if(/^\d{4}-\d{2}-\d{2}$/.test(launchDate)) void update({action:'set_date',key:r.page_key,launchDate});}}>Save</button><button type="button" className="action" disabled={busy} onClick={()=>setEditing(null)}>Cancel</button>{r.customDate && <button type="button" className="action" disabled={busy} onClick={()=>void update({action:'set_date',key:r.page_key,launchDate:null})}>Clear</button>}</span> : data.canEdit ? <button type="button" className="text-left" onClick={()=>setEditing(r.page_key)}>{r.goLive??'Set date'}</button> : (r.goLive??'Launch date needed')}</td><td>{number(r.clicks)}</td><td>{number(r.impressions)}</td><td>{(() => {
                    if (r.clicks == null) return '—';
                    const prior=r.totals(days(windowDays,today-(2*windowDays-1)*dayMs)).clicks;
                    if (!prior) return '—';
                    const delta=Math.round(100*(r.clicks-prior)/prior);
                    return (delta>0?'+':'')+delta+'%';
                })()}</td>
                <td>{data.canEdit && <button disabled={busy} aria-label={'Stop tracking '+r.title} onClick={()=>update({action:'remove',key:r.page_key})}>Untrack</button>}</td></tr>)}</tbody></table></div>
        {!filtered.length && <p>No matching tracked pages.</p>}
        <footer className="flex flex-wrap items-center gap-3"><button className="action primary" disabled={chosen.length<2} onClick={()=>setCompare(true)}>Compare pages ({chosen.length})</button>
            {!!selected.length && <button onClick={()=>select([])}>Clear</button>}
            {filtered.length>20 && <><button disabled={!visibleOffset} onClick={()=>setOffset(visibleOffset-20)}>Previous</button>
                <span>{visibleOffset+1}–{Math.min(visibleOffset+20,filtered.length)} of {filtered.length}</span>
                <button disabled={visibleOffset+20>=filtered.length} onClick={()=>setOffset(visibleOffset+20)}>Next</button></>}</footer></article>;
}
