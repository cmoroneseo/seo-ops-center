'use client';

import { useId } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AiSearchCardModel } from '@/lib/gsc/ai-card';

const count = new Intl.NumberFormat('en-US');
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 });
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function monthLabel(month: string) {
    return monthFormat.format(new Date(`${month}-01T00:00:00Z`));
}

function formatPercent(value: number | null) {
    return value === null ? '—' : percent.format(value);
}

function MonthlyTrend({ months }: { months: Extract<AiSearchCardModel, { state: 'ready' }>['months'] }) {
    return (
        <div className="min-w-0">
            <h3 className="text-sm font-semibold">Monthly AI clicks</h3>
            <div className="mt-2 h-40" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart accessibilityLayer={false} data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                        <CartesianGrid vertical={false} stroke="var(--border)" />
                        <XAxis dataKey="month" tickFormatter={value => monthLabel(String(value)).split(' ')[0]} axisLine={false} tickLine={false}
                            stroke="var(--muted-foreground)" fontSize={11} minTickGap={16} />
                        <YAxis allowDecimals={false} width={36} axisLine={false} tickLine={false} stroke="var(--muted-foreground)" fontSize={11} />
                        <Tooltip labelFormatter={label => monthLabel(String(label))} formatter={value => count.format(Number(value))}
                            contentStyle={{ background: 'var(--popover)', color: 'var(--popover-foreground)', borderColor: 'var(--border)', borderRadius: '0.5rem', fontSize: '0.75rem' }} />
                        <Bar dataKey="clicks" name="AI clicks" fill="var(--chart-1)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-muted-foreground">View monthly values</summary>
                <table className="mt-2 w-full text-left tabular-nums">
                    <thead><tr><th scope="col">Month</th><th scope="col" className="text-right">AI clicks</th></tr></thead>
                    <tbody>{months.map(row => <tr key={row.month}><th scope="row" className="py-1 font-normal">{monthLabel(row.month)}</th>
                        <td className="text-right">{row.clicks === null ? '—' : count.format(row.clicks)}</td></tr>)}</tbody>
                </table>
            </details>
        </div>
    );
}

export function AiSearchCard({ model }: { model: AiSearchCardModel }) {
    const titleId = useId();
    return (
        <section aria-labelledby={titleId} className="min-w-0 rounded-xl border border-border bg-card p-5">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight">AI Search</h2>
            <p className="mt-1 text-xs text-muted-foreground">Google AI Overviews and AI Mode</p>
            {model.state === 'loading' && (
                <>
                    <p role="status" className="sr-only">Loading AI Search data…</p>
                    <div className="mt-5 animate-pulse space-y-4 motion-reduce:animate-none" aria-hidden="true">
                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                            {['clicks', 'impressions', 'ctr', 'share'].map(metric => <div key={metric} className="h-12 rounded-lg bg-muted" />)}
                        </div>
                        <div className="h-40 rounded-lg bg-muted" />
                    </div>
                </>
            )}
            {model.state === 'error' && <p role="alert" className="mt-5 rounded-lg bg-muted/30 px-4 py-5 text-sm text-destructive">AI Search data could not be loaded. Refresh to try again.</p>}
            {(model.state === 'empty' || model.state === 'disconnected') && (
                <p className="mt-5 rounded-lg bg-muted/30 px-4 py-5 text-sm text-muted-foreground">
                    {model.state === 'disconnected' ? 'Connect Google Search Console to see AI Search data.' : 'No AI Search data is available yet.'}
                </p>
            )}
            {model.state === 'ready' && (
                <>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{dayFormat.format(new Date(model.range.start))} – {dayFormat.format(new Date(model.range.end))}</span>
                        {model.lowVolume && <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">Low volume</span>}
                    </div>
                    {model.daysSynced < model.daysExpected && <p className="mt-2 text-xs text-muted-foreground">AI data is available for {model.daysSynced} of {model.daysExpected} days in this period.</p>}
                    <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                        {[
                            ['AI clicks', count.format(model.clicks)],
                            ['AI impressions', count.format(model.impressions)],
                            ['AI CTR', formatPercent(model.ctr)],
                            ['AI share of web clicks', formatPercent(model.share === null ? null : Math.min(model.share, 1))],
                        ].map(([label, value]) => (
                            <div key={label}>
                                <dt className="text-sm text-muted-foreground">{label}</dt>
                                <dd className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{value}</dd>
                            </div>
                        ))}
                    </dl>
                    <p className="mt-3 text-xs text-muted-foreground">AI clicks are already included in your web clicks.</p>
                    {model.shareAboveWeb && <p className="mt-1 text-xs text-muted-foreground">AI clicks are higher than web clicks for this period. Web data may still be catching up.</p>}
                    <div className="mt-5 grid gap-5 border-t border-border pt-5 xl:grid-cols-2">
                        <MonthlyTrend months={model.months} />
                        <div className="min-w-0">
                            <h3 className="text-sm font-semibold">Top AI pages</h3>
                            {model.pages.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">No page data for this period.</p> : (
                                <table className="mt-2 w-full table-fixed text-left text-xs tabular-nums">
                                    <thead className="text-muted-foreground">
                                        <tr><th scope="col" className="font-medium">Page</th><th scope="col" className="w-12 text-right font-medium">Clicks</th>
                                            <th scope="col" className="w-24 text-right font-medium">Impressions</th></tr>
                                    </thead>
                                    <tbody>{model.pages.map(row => (
                                        <tr key={row.page} className="border-b border-border last:border-0">
                                            <td className="py-2 pr-2 break-all" title={row.page}>{row.page}</td>
                                            <td className="text-right">{count.format(row.clicks)}</td>
                                            <td className="text-right">{count.format(row.impressions)}</td>
                                        </tr>
                                    ))}</tbody>
                                </table>
                            )}
                        </div>
                    </div>
                </>
            )}
        </section>
    );
}
