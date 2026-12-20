'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDay, formatDayWithYear } from '@/lib/change-log/time';
import { channelKeys, earnedChannels } from '@/lib/ga4/ecommerce';
import type { RevenueReport, RevenueSummary } from '@/lib/ga4/ecommerce-report';
import { ptToday } from '@/lib/sync/months';

type Summary = Pick<RevenueSummary, 'kpis' | 'deltas' | 'start' | 'end'>;
type Result = { url: string; data?: Summary | RevenueReport; failed?: boolean };
const colors = { organic_search: 'var(--series)', organic_shopping: 'var(--teal)', ai_assistant: 'var(--violet)' };
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact' });
const money = (amount: number | null) => amount == null ? '—' : dollars.format(amount);

export function useRevenue(clientId: string | undefined, detail: boolean) {
    const url = clientId && '/api/clients/' + encodeURIComponent(clientId) + '/ga4/ecommerce-revenue' + (detail ? '' : '?summary=1');
    const [result, setResult] = useState<Result>();
    const [attempt, retry] = useState(0);
    useEffect(() => {
        if (!url) return;
        const controller = new AbortController();
        async function load(endpoint: string) {
            try {
                const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
                if (!response.ok) throw new Error();
                const data = await response.json();
                if (!controller.signal.aborted) setResult({ url: endpoint, data: data.available ? data : undefined });
            } catch {
                if (!controller.signal.aborted) setResult({ url: endpoint, failed: true });
            }
        }
        void load(url);
        return () => controller.abort();
    }, [url, attempt]);
    return {
        ...(result?.url === url ? result : undefined),
        loading: !!url && result?.url !== url,
        refresh: () => { setResult(undefined); retry(n => n + 1); },
    };
}

function Delta({ value }: { value: number | null }) {
    return <span className={value ? 'delta' + (value < 0 ? ' down' : '') : 'muted'} title="Change from the prior 28 days">
        {value == null ? '—' : (value > 0 ? '+' : '') + value + '%'}
    </span>;
}

export function SeoRevenueSummary({ data, href }: { data?: Summary; href: string }) {
    if (!data) return null;
    return <article>
        <Link className="seoLeadSummary revenueSummary" href={href}>
            <h2>SEO Revenue <ArrowRight /></h2>
            <strong>{money(data.kpis.revenue)}</strong>
            <span>Last 28 complete days · <Delta value={data.deltas.revenue} /></span>
        </Link>
    </article>;
}

function RevenueTrend({ trend }: Pick<RevenueReport, 'trend'>) {
    return <article>
        <div className="leadTools"><h2>Daily SEO revenue</h2></div>
        <div className="leadLegend">{channelKeys.map(key =>
            <span key={key} style={{ color: colors[key] }}>● {earnedChannels[key]}</span>)}</div>
        <div className="leadPlot">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 245 }}>
                <BarChart data={trend} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--line)" />
                    <XAxis dataKey="date" tickFormatter={formatDay} minTickGap={24} stroke="var(--gray)" tickLine={false} />
                    <YAxis tickFormatter={value => compact.format(value)} width={68} stroke="var(--gray)" axisLine={false} tickLine={false} />
                    <Tooltip formatter={value => money(Number(value))} labelFormatter={label => formatDayWithYear(String(label))}
                        cursor={{ fill: 'var(--wash)' }} contentStyle={{ background: 'var(--surface)', borderColor: 'var(--line)', borderRadius: 8 }} />
                    {channelKeys.map(key => <Bar key={key} stackId="revenue" dataKey={key} name={earnedChannels[key]}
                        fill={colors[key]} maxBarSize={48} isAnimationActive={false} />)}
                </BarChart>
            </ResponsiveContainer>
        </div>
        <details className="leadDaily">
            <summary>View daily revenue</summary>
            <table aria-label="Daily SEO revenue">
                <thead><tr><th>Date (PT)</th>{channelKeys.map(key => <th key={key}>{earnedChannels[key]}</th>)}<th>Total</th></tr></thead>
                <tbody>{trend.map(day => <tr key={day.date}>
                    <th scope="row">{formatDayWithYear(day.date)}</th>
                    {channelKeys.map(key => <td key={key}>{money(day[key])}</td>)}
                    <td>{money(channelKeys.reduce((sum, key) => sum + day[key], 0))}</td>
                </tr>)}</tbody>
            </table>
        </details>
    </article>;
}

function RevenuePages({ clientId, data }: { clientId: string; data: RevenueReport }) {
    const [added, setAdded] = useState(new Set<string>());
    const [pending, setPending] = useState<string>();
    const [failed, setFailed] = useState(false);
    async function track({ url, pageKey }: RevenueReport['pages'][number]) {
        setPending(pageKey);
        setFailed(false);
        try {
            const response = await fetch('/api/search-reporting/tracked-pages?clientId=' + encodeURIComponent(clientId), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'add-url', url, title: pageKey.slice(0, 200), pageType: 'Other',
                    trackingMode: 'optimization', eventDate: ptToday(new Date()) }),
            });
            if (!response.ok) throw new Error();
            setAdded(old => new Set(old).add(pageKey));
        } catch {
            setFailed(true);
        } finally {
            setPending(undefined);
        }
    }
    return <article>
        <h2>Top Revenue-Driving Pages</h2>
        {failed && <p role="alert" className="leadNotice">Could not track this page. Check the client domain and your permissions.</p>}
        {data.pages.length ? <div className="leadScroll">
            <table aria-label="Top Revenue-Driving Pages">
                <thead><tr><th>Landing Page URL</th><th>Purchases</th><th>SEO Revenue</th><th>Status</th></tr></thead>
                <tbody>{data.pages.map(page => <tr key={page.pageKey}>
                    <td className="leadPath">{page.url ? <a href={page.url} target="_blank" rel="noreferrer">{page.url}</a> : page.pageKey}</td>
                    <td>{page.purchases.toLocaleString()}</td><td>{money(page.revenue)}</td>
                    <td>{page.tracked || added.has(page.pageKey) ? <span className="uiBadge">Tracked</span>
                        : data.canTrackPages && page.url ? <button disabled={!!pending} onClick={() => void track(page)}>
                            {pending === page.pageKey ? 'Tracking…' : '+ Track page'}
                        </button> : 'Untracked'}</td>
                </tr>)}</tbody>
            </table>
        </div> : <p className="empty">No landing pages with purchases in this period.</p>}
    </article>;
}

export function SeoRevenue({ clientId, data }: { clientId: string; data: RevenueReport }) {
    return <div className="seoLeads seoRevenue">
        <div className="leadTools"><h2>SEO Revenue</h2><span className="muted">GA4 · USD</span></div>
        <p className="muted">Last 28 complete days · {formatDayWithYear(data.start)} – {formatDayWithYear(data.end)} PT
            {' · Compared with '}{formatDayWithYear(data.priorStart)} – {formatDayWithYear(data.priorEnd)}</p>
        <article className="leadKpis revenueKpis" aria-label="SEO revenue metrics">
            {(['revenue', 'purchases', 'aov'] as const).map((key, index) => <div key={key}>
                <h3>{['Total SEO Revenue', 'Purchases', 'Avg Order Value (AOV)'][index]}</h3>
                <strong>{key === 'purchases' ? data.kpis.purchases.toLocaleString() : money(data.kpis[key])}</strong>
                <small><Delta value={data.deltas[key]} /> vs prior 28 days</small>
            </div>)}
            <div><h3>Revenue by channel</h3>
                {channelKeys.map(key => <small key={key}>{earnedChannels[key]} <b>{money(data.channels[key])}</b></small>)}
            </div>
        </article>
        <RevenueTrend trend={data.trend} />
        <article>
            <h2>Top Products Sold</h2>
            {data.products.length ? <div className="leadScroll">
                <table aria-label="Top Products Sold">
                    <thead><tr><th>Product</th><th>Units Sold</th><th>SEO Revenue</th></tr></thead>
                    <tbody>{data.products.map(product => <tr key={product.name}>
                        <td className="leadPath">{product.name}</td><td>{product.units.toLocaleString()}</td><td>{money(product.revenue)}</td>
                    </tr>)}</tbody>
                </table>
            </div> : <p className="empty">No products reported in this period.</p>}
        </article>
        <RevenuePages clientId={clientId} data={data} />
    </div>;
}
