'use client';
import { useState, type ReactNode } from 'react';
import { AreaChart, Area, CartesianGrid, ResponsiveContainer, XAxis, YAxis, Tooltip } from 'recharts';
import { MousePointer2, Eye, ChartNoAxesColumnIncreasing, Target, Printer, ChevronLeft } from 'lucide-react';
import { monthLabel, formatMetric } from '@/lib/reports/sections';
import { reportWindow } from '@/lib/dashboard/report-window';
import { PortalLink } from './PortalViewContext';
import type { ClientReportModel } from '@/lib/reports/render-model';

export function ReportHeading({
    title,
    period,
    children,
}: {
    title: string;
    period: string;
    children?: ReactNode;
}) {
    return (
        <div className="clientDesign reportPilotHeader print-hidden print:hidden">
            <div className="portal">
                <div className="pBody">
                    <PortalLink href="/portal/reports" className="pLink">
                        <ChevronLeft />
                        All reports
                    </PortalLink>
                    <div className="pTitle">
                        <div>
                            <h1>{title}</h1>
                            <p>{period}</p>
                        </div>
                        <div className="reportTools">
                            {children}
                            <button className="action blue" onClick={() => window.print()}>
                                <Printer />
                                Print / PDF
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

const fields = [
    ['organic_clicks', 'Organic clicks', 'number', MousePointer2],
    ['impressions', 'Impressions', 'number', Eye],
    ['avg_position', 'Avg. position', 'decimal', ChartNoAxesColumnIncreasing],
    ['ctr', 'CTR', 'percent', Target],
] as const;
export function ReportSummary({ history, reportMonth }: { reportMonth: string; history: { month: string; data: Record<string, unknown> }[] }) {
    const [selected, choose] = useState(0);
    const [key, label, format] = fields[selected];
    const months = reportWindow(history, reportMonth);
    const latest = months.at(-1);
    if (!latest) return null;
    const points = months.map((m) => {
        const raw = m.data?.[key];
        const value =
            typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : null;
        return { month: m.month, value: value !== null && Number.isFinite(value) ? value : null };
    });
    return (
        <div className="clientDesign print-hidden print:hidden">
            <div className="portal">
                <div className="pBody">
                    <article className="pReport">
                        <h2>Performance summary</h2>
                        <p>{latest.data ? 'Google Search Console · ' : 'No Google Search Console measurements for '}{monthLabel(latest.month)}</p>
                        <div className="pMetrics">
                            {fields.map(([k, name, f, Icon], i) => (
                                <button key={k} onClick={() => choose(i)} aria-pressed={i === selected}>
                                    <span>
                                        <Icon />
                                        {name}
                                    </span>
                                    <b>{formatMetric(latest.data?.[k], f)}</b>
                                </button>
                            ))}
                        </div>
                        {points.some((p) => p.value !== null) ? (
                            <div className="reportGraph" aria-label={label + ' by month'}>
                                <ResponsiveContainer
                                    height="100%"
                                    width="100%"
                                    initialDimension={{ width: 740, height: 245 }}
                                >
                                    <AreaChart
                                        data={points}
                                        margin={{ top: 24, bottom: 4, right: 25, left: 2 }}
                                    >
                                        <defs>
                                            <linearGradient id="reportTone" x1="0" y1="0" x2="0" y2="1">
                                                <stop stopColor="var(--series)" stopOpacity={0.22} />
                                                <stop offset="1" stopColor="var(--series)" stopOpacity={0} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid
                                            vertical={false}
                                            stroke="var(--border)"
                                            strokeDasharray="3 4"
                                        />
                                        <XAxis
                                            dataKey="month"
                                            tickFormatter={(v) => monthLabel(v).slice(0, 3)}
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fontSize: 12, fill: 'var(--quiet)' }}
                                        />
                                        <YAxis
                                            reversed={key === 'avg_position'}
                                            tickFormatter={(v) => formatMetric(v, format)}
                                            width={72}
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fontSize: 12, fill: 'var(--quiet)' }}
                                        />
                                        <Tooltip
                                            labelFormatter={(v) => monthLabel(String(v))}
                                            formatter={(v) => formatMetric(v, format)}
                                            contentStyle={{
                                                background: 'var(--surface)',
                                                border: '1px solid var(--border)',
                                                borderRadius: 10,
                                            }}
                                        />
                                        <Area
                                            type="linear"
                                            dataKey="value"
                                            name={label}
                                            stroke="var(--series)"
                                            fill="url(#reportTone)"
                                            strokeWidth={3}
                                            dot={{ r: 3 }}
                                            isAnimationActive={false}
                                        />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        ) : (
                            <p className="pEmpty">No {label.toLowerCase()} data in this report.</p>
                        )}
                    </article>
                </div>
            </div>
        </div>
    );
}

export function DailyTrend({ points }: { points: NonNullable<ClientReportModel['trend']> }) {
    const [key, select] = useState<'clicks' | 'impressions'>(() =>
        points.some((d) => d.clicks != null) ? 'clicks' : 'impressions',
    );
    if (!points.some((d) => d.clicks != null || d.impressions != null)) return null;
    return (
        <div className="dailyTrend print:hidden">
            <div role="group" aria-label="Daily metric">
                {(['clicks', 'impressions'] as const).map((field) => (
                    <button
                        key={field}
                        aria-pressed={key === field}
                        disabled={!points.some((d) => d[field] != null)}
                        onClick={() => select(field)}
                    >
                        {field === 'clicks' ? <MousePointer2 size={16} /> : <Eye size={16} />}
                        {field === 'clicks' ? 'Organic clicks' : 'Impressions'}
                    </button>
                ))}
            </div>
            <div className="reportGraph">
                <ResponsiveContainer
                    width="100%"
                    height="100%"
                    initialDimension={{ width: 720, height: 255 }}
                >
                    <AreaChart data={points} margin={{ top: 20, right: 15, bottom: 4, left: 0 }}>
                        <defs>
                            <linearGradient id="dailySearch" x1="0" y1="0" x2="0" y2="1">
                                <stop stopColor="var(--chart-1)" stopOpacity={0.22} />
                                <stop offset="1" stopColor="var(--chart-1)" stopOpacity={0} />
                            </linearGradient>
                        </defs>
                        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                        <XAxis
                            dataKey="date"
                            tickFormatter={(d) => String(Number(d.slice(-2)))}
                            tickLine={false}
                            axisLine={false}
                            tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
                        />
                        <YAxis
                            width={54}
                            tickFormatter={(v) =>
                                Intl.NumberFormat('en-US', { notation: 'compact' }).format(v)
                            }
                            tickLine={false}
                            axisLine={false}
                            tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
                        />
                        <Tooltip
                            contentStyle={{
                                background: 'var(--card)',
                                border: '1px solid var(--border)',
                                borderRadius: 10,
                            }}
                        />
                        <Area
                            dataKey={key}
                            name={key === 'clicks' ? 'Organic clicks' : 'Impressions'}
                            stroke="var(--chart-1)"
                            fill="url(#dailySearch)"
                            strokeWidth={2.5}
                            dot={{ r: 2 }}
                            isAnimationActive={false}
                        />
                    </AreaChart>
                </ResponsiveContainer>
            </div>
            <details>
                <summary>Daily search data</summary>
                <table>
                    <thead>
                        <tr>
                            <th>Date</th>
                            <th>Clicks</th>
                            <th>Impressions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {points.map((d) => (
                            <tr key={d.date}>
                                <td>{d.date}</td>
                                <td>{formatMetric(d.clicks, 'number')}</td>
                                <td>{formatMetric(d.impressions, 'number')}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </details>
        </div>
    );
}
