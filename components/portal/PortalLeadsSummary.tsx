'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDay } from '@/lib/change-log/time';
import { portalDate } from '@/lib/portal/dashboard';
import type { PortalLeads } from '@/lib/portal/leads';
import { countLabel, leadBreakdown } from '@/lib/whatconverts/labels';

const metrics = [
    ['total', 'Total SEO Leads'],
    ['organic', 'Organic SEO'],
    ['gbp', 'GBP'],
    ['ai', 'AI Search'],
] as const;
const tick = { fontSize: 10, fill: 'var(--muted-foreground)' };
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

function Change({ value, rate = false }: { value: number | null; rate?: boolean }) {
    const amount = value === null ? null : rate ? Number((value * 100).toFixed(1)) : value;
    const color = !amount ? 'text-muted-foreground'
        : amount > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive';
    return (
        <span className={`text-xs font-bold whitespace-nowrap ${color}`} title="Change from previous period">
            {amount === null ? '—' : amount.toLocaleString('en-US', { signDisplay: 'exceptZero' }) + (rate ? ' pp' : '')}
        </span>
    );
}

export function PortalLeadsSummary({ leads }: { leads: PortalLeads }) {
    const { start, end, kpis, deltas, trend } = leads;
    const showAi = kpis.ai.total > 0;
    const visibleMetrics = showAi ? metrics : metrics.filter(([key]) => key !== 'ai');
    return (
        <section className="portal-panel mt-6" aria-labelledby="leads-heading">
            <h2 id="leads-heading">Organic &amp; GBP Leads</h2>
            <p className="portal-panel-description">
                {portalDate(start)} – {portalDate(end)} PT · {deltas.total === null
                    ? 'Previous period unavailable'
                    : 'Compared with the previous 28 days. Rate changes are in percentage points (pp).'}
            </p>
            <dl className={'portal-lead-metrics' + (showAi ? ' portal-lead-metrics-ai' : '')}>
                {visibleMetrics.map(([key, label]) => {
                    const counts = kpis[key];
                    return (
                        <div key={key}>
                            <dt>{label}</dt>
                            <dd>
                                <span className="portal-metric-value">{counts.total.toLocaleString('en-US')}</span>
                                <Change value={deltas[key]} />
                            </dd>
                            <dd>{leadBreakdown(counts)} <br />{countLabel(counts.qualifiedCalls, 'qualified call')} </dd>
                        </div>
                    );
                })}
                <div>
                    <dt>Call answer rate</dt>
                    <dd>
                        <span className="portal-metric-value">{kpis.answerRate === null ? '—' : percent.format(kpis.answerRate)}</span>
                        <Change value={deltas.answerRate} rate />
                    </dd>
                    <dd>
                        Qualified call rate <br />
                        <strong>{kpis.qualifiedRate === null ? '—' : percent.format(kpis.qualifiedRate)}</strong>{' '}
                        <Change value={deltas.qualifiedRate} rate />
                    </dd>
                </div>
            </dl>

            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <h3 className="font-semibold">Daily leads</h3>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-chart-1" />Organic SEO</span>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-chart-3" />Google Business Profile (GBP)</span>
                {showAi && <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: 'var(--violet)' }} />AI Search</span>}
            </div>
            <div className="mt-3 h-[190px] w-full" role="img" aria-label="Daily leads by source. Counts are available in the table below.">
                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 720, height: 190 }}>
                    <BarChart data={trend} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={formatDay} tick={tick} axisLine={false} tickLine={false} minTickGap={24} />
                        <YAxis allowDecimals={false} width={36} tick={tick} axisLine={false} tickLine={false} />
                        <Tooltip labelFormatter={label => portalDate(String(label))} cursor={{ fill: 'var(--muted)' }}
                            contentStyle={{ borderRadius: 8, fontSize: 12, borderColor: 'var(--border)', backgroundColor: 'var(--popover)' }}
                            itemStyle={{ color: 'var(--popover-foreground)' }} />
                        <Bar dataKey="organic" name="Organic SEO" stackId="leads" fill="var(--chart-1)" isAnimationActive={false} />
                        <Bar dataKey="gbp" name="GBP" stackId="leads" fill="var(--chart-3)" isAnimationActive={false} />
                        {showAi && <Bar dataKey="ai" name="AI Search" stackId="leads" fill="var(--violet)" isAnimationActive={false} />}
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <details className="mt-2 text-xs text-muted-foreground">
                <summary>View daily leads</summary>
                <table className="mt-2 w-full text-right tabular-nums">
                    <caption className="sr-only">Daily leads by source</caption>
                    <thead><tr><th className="py-2 text-left">Date (PT)</th><th>Organic SEO</th><th>GBP</th>{showAi && <th>AI Search</th>}</tr></thead>
                    <tbody>{trend.map(day => (
                        <tr key={day.date} className="border-t border-border">
                            <th scope="row" className="py-2 text-left font-normal">{portalDate(day.date)}</th>
                            <td>{day.organic.toLocaleString('en-US')}</td>
                            <td>{day.gbp.toLocaleString('en-US')}</td>
                            {showAi && <td>{day.ai.toLocaleString('en-US')}</td>}
                        </tr>
                    ))}</tbody>
                </table>
            </details>
        </section>
    );
}
