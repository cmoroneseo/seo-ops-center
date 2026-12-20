'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDay } from '@/lib/change-log/time';
import { channelKeys, earnedChannels } from '@/lib/ga4/ecommerce';
import { portalDate } from '@/lib/portal/dashboard';
import type { PortalRevenue } from '@/lib/portal/revenue';

const metrics = [
    ['revenue', 'Total SEO Revenue ($)'],
    ['purchases', 'Purchases'],
    ['aov', 'Avg Order Value (AOV)'],
] as const;
const colors = {
    organic_search: { dot: 'bg-chart-1', fill: 'var(--chart-1)' },
    organic_shopping: { dot: 'bg-chart-3', fill: 'var(--chart-3)' },
    ai_assistant: { dot: 'bg-chart-4', fill: 'var(--chart-4)' },
};
const tick = { fontSize: 10, fill: 'var(--muted-foreground)' };
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const axisCurrency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact' });
const change = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero', maximumFractionDigits: 1 });

function Change({ value }: { value: number | null }) {
    const color = !value ? 'text-muted-foreground'
        : value > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive';
    return (
        <span className={`text-xs font-bold whitespace-nowrap ${color}`} title="Change from previous period">
            {value === null ? '—' : change.format(value) + '%'}
        </span>
    );
}

export function PortalRevenueSummary({ revenue }: { revenue: PortalRevenue }) {
    const { start, end, kpis, deltas, channels, trend, products } = revenue;
    return (
        <section className="portal-panel mt-6" aria-labelledby="revenue-heading">
            <h2 id="revenue-heading">SEO Revenue</h2>
            <p className="portal-panel-description">
                {portalDate(start)} – {portalDate(end)} PT · Compared with the previous 28 days.
            </p>
            <dl className="portal-lead-metrics">
                {metrics.map(([key, label]) => {
                    const value = kpis[key];
                    return (
                        <div key={key}>
                            <dt>{label}</dt>
                            <dd>
                                <span className="portal-metric-value [overflow-wrap:anywhere]">
                                    {value === null ? '—' : key === 'purchases' ? value.toLocaleString('en-US') : currency.format(value)}
                                </span>
                                <Change value={deltas[key]} />
                            </dd>
                        </div>
                    );
                })}
                <div>
                    <dt>Revenue by channel</dt>
                    <dd>
                        <ul className="w-full space-y-1">
                            {channelKeys.map(key => (
                                <li key={key} className="flex flex-wrap justify-between gap-x-2">
                                    {earnedChannels[key]} <strong>{currency.format(channels[key])}</strong>
                                </li>
                            ))}
                        </ul>
                    </dd>
                </div>
            </dl>

            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <h3 className="font-semibold">Daily revenue</h3>
                {channelKeys.map(key => (
                    <span key={key} className="flex items-center gap-1.5">
                        <span className={`size-2 rounded-full ${colors[key].dot}`} />{earnedChannels[key]}
                    </span>
                ))}
            </div>
            <div className="mt-3 h-[190px] w-full" role="img" aria-label="Daily revenue by channel. Amounts are available in the table below.">
                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 720, height: 190 }}>
                    <BarChart data={trend} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={formatDay} tick={tick} axisLine={false} tickLine={false} minTickGap={24} />
                        <YAxis width={52} tickFormatter={axisCurrency.format} tick={tick} axisLine={false} tickLine={false} />
                        <Tooltip labelFormatter={label => portalDate(String(label))} formatter={value => currency.format(Number(value))}
                            cursor={{ fill: 'var(--muted)' }}
                            contentStyle={{ borderRadius: 8, fontSize: 12, borderColor: 'var(--border)', backgroundColor: 'var(--popover)' }}
                            itemStyle={{ color: 'var(--popover-foreground)' }} />
                        {channelKeys.map(key => (
                            <Bar key={key} dataKey={key} name={earnedChannels[key]} stackId="revenue" fill={colors[key].fill} isAnimationActive={false} />
                        ))}
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <details className="mt-2 overflow-x-auto text-xs text-muted-foreground">
                <summary>View daily revenue</summary>
                <table className="mt-2 w-full text-right tabular-nums">
                    <caption className="sr-only">Daily revenue by channel</caption>
                    <thead><tr>
                        <th scope="col" className="py-2 text-left">Date (PT)</th>
                        {channelKeys.map(key => <th scope="col" key={key} className="pl-3">{earnedChannels[key]}</th>)}
                    </tr></thead>
                    <tbody>{trend.map(day => (
                        <tr key={day.date} className="border-t border-border">
                            <th scope="row" className="py-2 text-left font-normal whitespace-nowrap">{portalDate(day.date)}</th>
                            {channelKeys.map(key => <td key={key} className="pl-3">{currency.format(day[key])}</td>)}
                        </tr>
                    ))}</tbody>
                </table>
            </details>
            {products.length > 0 && (
                <div className="mt-6 overflow-x-auto">
                    <table className="w-full text-right text-xs tabular-nums">
                        <caption className="pb-2 text-left font-semibold">Top Products Sold</caption>
                        <thead><tr className="text-muted-foreground">
                            <th scope="col" className="py-2 text-left">Product</th>
                            <th scope="col" className="pl-3">Units Sold</th>
                            <th scope="col" className="pl-3">SEO Revenue</th>
                        </tr></thead>
                        <tbody>{products.map(product => (
                            <tr key={product.name} className="border-t border-border">
                                <th scope="row" className="py-2 text-left font-normal [overflow-wrap:anywhere]">{product.name}</th>
                                <td className="pl-3">{product.units.toLocaleString('en-US')}</td>
                                <td className="pl-3">{currency.format(product.revenue)}</td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
