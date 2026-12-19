'use client';

import { useEffect, useState } from 'react';
import { normalizeResultUrl } from '@/lib/search-reporting/result-url';
import type { UrlResultsPayload } from '@/lib/search-reporting/url-results-load';

const host = 'luxurioushvacinc.com';
const pages = [
    { title: 'Heating', path: '/our-services/heating' },
    { title: 'Air Conditioning', path: '/our-services/air-conditioning' },
];

export function luxuriousPilot(domain?: string, name = '') {
    if (!domain?.trim()) return /^luxurious(?: hvac(?: inc\.?)?)?$/i.test(name.trim());
    const raw = domain.trim();
    return normalizeResultUrl(raw.includes('://') ? raw : 'https://' + raw)?.split('/')[0] === host;
}

function isPayload(value: unknown): value is UrlResultsPayload {
    if (!value || typeof value !== 'object') return false;
    const payload = value as UrlResultsPayload;
    return typeof payload.connected === 'boolean' && !!payload.byId && typeof payload.byId === 'object';
}

export function PageLaunchComparison({
    clientId,
    userId,
    siteHost = host,
    trackedPages = pages,
}: {
    clientId: string;
    userId: string;
    siteHost?: string;
    trackedPages?: { title: string; path: string }[];
}) {
    const [open, setOpen] = useState(false);
    const preference = 'seo-ops:tracked-service-pages:' + userId + ':' + clientId;
    useEffect(() => {
        try { setOpen(localStorage.getItem(preference) === 'tracked'); } catch { /* Storage is optional. */ }
    }, [preference]);
    function toggleTracking() {
        setOpen(!open);
        try {
            if (open) localStorage.removeItem(preference);
            else localStorage.setItem(preference, 'tracked');
        } catch { /* Keep the comparison usable for this visit. */ }
    }
    const [data, setData] = useState<UrlResultsPayload>();
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = useState(0);
    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        setData(undefined);
        setFailed(false);
        fetch('/api/search-reporting/url-results?clientId=' + encodeURIComponent(clientId), {
            signal: controller.signal, cache: 'no-store',
        }).then(async response => {
            if (response.redirected || !response.ok) throw Error();
            const result: unknown = await response.json();
            if (!isPayload(result)) throw Error();
            if (!controller.signal.aborted) setData(result);
        }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [open, clientId, attempt]);
    return <article>
        <h2>Service page performance</h2>
        <button type="button" className="action primary" aria-expanded={open}
            onClick={toggleTracking}>{open ? 'Stop tracking on this device' : 'Track page performance'}</button>
        {open && (failed ? <p role="alert">Page results could not load. <button onClick={() => {
            setFailed(false); retry(value => value + 1);
        }}>Try again</button></p> : !data ? <p role="status">Loading page results…</p> :
            !data.connected ? <p>Connect Search Console to see search performance.</p> :
            <div className="mt-4 grid gap-4 sm:grid-cols-2">{trackedPages.map(({title,path}) => {
                const record = data.pages?.filter(row => normalizeResultUrl(row.url) === siteHost + path)
                    .sort((a,b) => a.goLive.localeCompare(b.goLive))[0];
                const result = record && data.byId[record.id];
                return <section key={path} className="min-w-0 rounded-xl border border-border bg-card p-4">
                    <h3><a href={'https://www.' + siteHost + path}>{title}</a></h3>
                    {record ? <p className="text-sm text-muted-foreground">Published {record.goLive}</p> :
                        <p>Add this URL and its publication date to the published deliverable to start measuring.</p>}
                    {result?.kind === 'measured' ? <>
                        <dl className="my-3 grid grid-cols-2 gap-3">{[
                            ['Organic clicks',result.clicks.toLocaleString()],['Impressions',result.impressions.toLocaleString()],
                            ['Average position',result.position?.toFixed(1) ?? 'Unavailable'],
                        ].map(([label,value]) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt>
                            <dd className="text-lg font-semibold tabular-nums">{value}</dd></div>)}</dl>
                        {result.queries.length > 0 && <><h4>Top searches</h4><ul>{result.queries.map(q =>
                            <li key={q.query}>{q.query}</li>)}</ul></>}
                    </> : record && <p>{result?.kind === 'not_indexed' ? 'No search impressions recorded yet.' :
                        'Waiting for Search Console page results.'}</p>}
                </section>;
            })}</div>)}
    </article>;
}
