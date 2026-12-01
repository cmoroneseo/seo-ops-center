'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { searchJoinMessage, type SiteSearchJoinPayload } from '@/lib/site-inventory/search-join';

const number = new Intl.NumberFormat('en-US');
const windowDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const crawlDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/Los_Angeles' });

const lists = [
    ['technical', 'Pages with traffic but technical problems'],
    ['metadata', 'High-impression pages with missing metadata'],
    ['broken', 'Broken pages that had traffic'],
] as const;

export function SiteSearchJoinContent({ data, clientId }: { data: SiteSearchJoinPayload; clientId: string }) {
    const message = searchJoinMessage(data);
    const hasRows = data.status === 'ready' && lists.some(([key]) => data[key].rows.length > 0);
    return <>
        <div className="space-y-1 text-sm text-muted-foreground">
            <p>Search data: last 28 days to {windowDate.format(new Date(data.windowEnd))}.{data.crawlDate && <> Crawl: {crawlDate.format(new Date(data.crawlDate))}.</>}</p>
            <p>Search Console data can lag a few days.{data.daysWithData !== undefined && data.daysWithData < 28 && <> Search Console history is available for {data.daysWithData} of the 28 days.</>}</p>
        </div>
        {message && <p className="text-sm">
            {data.status === 'not_connected' ? <>
                <Link href={`/workspace/${encodeURIComponent(clientId)}?tab=integrations`} className="font-medium text-primary underline underline-offset-2">Connect Search Console</Link> for this client to see which problem pages get search traffic.
            </> : message}
        </p>}
        {data.status === 'ready' && <>
            {hasRows && <p className="text-xs text-muted-foreground">A noindex instruction asks Google to leave a page out of search results. A canonical URL tells Google which address you prefer for a page.</p>}
            {lists.map(([key, title]) => {
                const list = data[key];
                if (!list.rows.length) return null;
                return <section key={key} className="min-w-0 rounded-xl border border-border p-3 sm:p-4">
                    <h4 className="text-sm font-semibold">{title}</h4>
                    <ul className="mt-2 divide-y divide-border">
                        {list.rows.map(row => <li key={row.url} className="space-y-1 py-2 text-sm">
                            <p className="break-all font-medium">{row.url}</p>
                            <p className="text-muted-foreground">{number.format(row.clicks)} {row.clicks === 1 ? 'click' : 'clicks'}, {number.format(row.impressions)} {row.impressions === 1 ? 'time' : 'times'} shown in Google over the last 28 days</p>
                            <p>{row.problems.join(' · ')}</p>
                        </li>)}
                    </ul>
                    {list.more > 0 && <p className="mt-1 text-sm text-muted-foreground">and {number.format(list.more)} more</p>}
                </section>;
            })}
            {data.notChecked > 0 && <p className="text-sm text-muted-foreground">Some checks could not be completed for {number.format(data.notChecked)} {data.notChecked === 1 ? 'page' : 'pages'} with search traffic.</p>}
            {data.notCrawled > 0 && <p className="text-sm text-muted-foreground">{number.format(data.notCrawled)} {data.notCrawled === 1 ? 'page with search traffic was' : 'pages with search traffic were'} not part of this crawl</p>}
        </>}
    </>;
}

export function SiteSearchJoinPanel({ clientId }: { clientId: string }) {
    const [state, setState] = useState<SiteSearchJoinPayload | 'error' | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch(`/api/site-inventory/search-join?clientId=${encodeURIComponent(clientId)}`, {
                    signal: controller.signal,
                    cache: 'no-store',
                });
                if (!response.ok) throw new Error('Search Console request failed');
                const payload = await response.json() as SiteSearchJoinPayload;
                if (!controller.signal.aborted) setState(payload);
            } catch {
                if (!controller.signal.aborted) setState('error');
            }
        }
        void load();
        return () => controller.abort();
    }, [clientId]);

    return <section className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 xl:col-span-2">
        <h3 className="text-lg font-semibold">Search traffic meets site problems</h3>
        {state === null ? <p className="text-sm text-muted-foreground" role="status">Loading Search Console data…</p>
            : state === 'error' ? <p className="text-sm text-muted-foreground" role="status">Couldn&apos;t load Search Console data. Try again later.</p>
            : <SiteSearchJoinContent data={state} clientId={clientId} />}
    </section>;
}
