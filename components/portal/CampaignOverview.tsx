'use client';
import { ArrowRight, BookOpen, CheckCircle2, FileText, ChevronRight } from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, CartesianGrid, XAxis, YAxis, Tooltip } from 'recharts';
import { first90Days, portalDate } from '@/lib/portal/dashboard';
import type { PortalHome, PortalReportSummary } from '@/lib/portal/data';
import { monthLabel } from '@/lib/reports/sections';
import { PortalLink as Link } from './PortalViewContext';

type Summary = Pick<
    PortalHome,
    'waiting' | 'shipped' | 'performance' | 'plan' | 'latestReport' | 'managerName'
> & { launchDate?: string; today: string };

export function CampaignOverview({
    waiting,
    shipped,
    performance,
    plan,
    latestReport,
    launchDate,
    managerName,
    today,
}: Summary) {
    const periods = first90Days(plan.items, launchDate);
    const months = [...performance].sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
    const current = months.at(-1);
    const impressions = current?.clicks == null;
    const metric = impressions ? 'impressions' : 'clicks';
    const value = current?.[metric];
    const prior = impressions ? current?.previousImpressions : current?.previousClicks;
    const delta = value != null && prior != null && prior > 0 ? ((value - prior) * 100) / prior : null;
    return (
        <div className="clientDesign">
            <div className="portal">
                <div className="pBody">
                    <div className="pTitle">
                        <div>
                            <h1>Campaign overview</h1>
                            <p>
                                {launchDate && 'Launch ' + portalDate(launchDate) + ' · '}Account manager ·{' '}
                                {managerName}
                            </p>
                        </div>
                    </div>
                    {plan.shared && (
                        <article className="journey">
                            <h2>
                                {periods ? 'Your first 90 days' : plan.title}
                                <Link className="push pLink" href="/portal/plan">
                                    View campaign <ArrowRight />
                                </Link>
                            </h2>
                            {periods ? (
                                <div className="pSteps">
                                    {periods.map((phase, i) => (
                                        <div
                                            key={phase.start}
                                            data-current={today >= phase.start && today <= phase.end}
                                        >
                                            <b>{i + 1}</b>
                                            <div>
                                                <strong>{phase.label}</strong>
                                                <p>
                                                    {phase.items.length
                                                        ? phase.completed +
                                                          ' of ' +
                                                          phase.items.length +
                                                          ' activities complete'
                                                        : 'No activities scheduled'}
                                                </p>
                                                <small>
                                                    {portalDate(phase.start)} – {portalDate(phase.end)}
                                                </small>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p>
                                    {plan.items.filter((t) => t.status === 'done').length} of{' '}
                                    {plan.items.length} activities complete
                                </p>
                            )}
                        </article>
                    )}
                    <div className="pGrid">
                        <article className="pPerformance">
                            <h2>
                                Search performance
                                {latestReport && (
                                    <Link className="push pLink" href={'/portal/reports/' + latestReport.id}>
                                        Full report <ArrowRight />
                                    </Link>
                                )}
                            </h2>
                            {current && value != null ? (
                                <>
                                    <p>
                                        {impressions ? 'Search impressions' : 'Organic clicks'} ·{' '}
                                        {monthLabel(current.month)}
                                    </p>
                                    <div className="pStat">
                                        <b>{value.toLocaleString('en-US')}</b>
                                        {delta != null && (
                                            <div>
                                                <strong
                                                    style={{
                                                        color: delta < 0 ? 'var(--danger)' : 'var(--success)',
                                                    }}
                                                >
                                                    {delta > 0 ? '+' : ''}
                                                    {delta.toFixed(1)}%
                                                </strong>
                                                <small>vs. prior month</small>
                                            </div>
                                        )}
                                    </div>
                                    <div className="portalGraph" aria-label="Monthly search performance">
                                        <ResponsiveContainer
                                            width="100%"
                                            height="100%"
                                            initialDimension={{ width: 510, height: 220 }}
                                        >
                                            <AreaChart
                                                data={months}
                                                margin={{ right: 18, top: 14, left: -5, bottom: 4 }}
                                            >
                                                <defs>
                                                    <linearGradient
                                                        id="portalArea"
                                                        x1="0"
                                                        y1="0"
                                                        x2="0"
                                                        y2="1"
                                                    >
                                                        <stop stopColor="var(--series)" stopOpacity={0.25} />
                                                        <stop
                                                            offset="1"
                                                            stopColor="var(--series)"
                                                            stopOpacity={0.01}
                                                        />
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
                                                    width={58}
                                                    axisLine={false}
                                                    tickLine={false}
                                                    tick={{ fontSize: 12, fill: 'var(--quiet)' }}
                                                    tickFormatter={(v) =>
                                                        Intl.NumberFormat('en-US', {
                                                            notation: 'compact',
                                                        }).format(v)
                                                    }
                                                />
                                                <Tooltip
                                                    labelFormatter={(v) => monthLabel(String(v))}
                                                    contentStyle={{
                                                        background: 'var(--surface)',
                                                        border: '1px solid var(--border)',
                                                        borderRadius: 10,
                                                    }}
                                                />
                                                <Area
                                                    dataKey={metric}
                                                    name={impressions ? 'Impressions' : 'Organic clicks'}
                                                    stroke="var(--series)"
                                                    strokeWidth={3}
                                                    dot={{ r: 3 }}
                                                    fill="url(#portalArea)"
                                                    isAnimationActive={false}
                                                />
                                            </AreaChart>
                                        </ResponsiveContainer>
                                    </div>
                                </>
                            ) : (
                                <p className="pEmpty">No search data shared for this period.</p>
                            )}
                        </article>
                        <div className="pStack">
                            <article className="pQueue">
                                <h2>
                                    Needs your review <span className="counter">{waiting.length}</span>
                                </h2>
                                {waiting.slice(0, 3).map((t) => (
                                    <Link
                                        className="queueLink"
                                        key={t.kind + t.id}
                                        href={
                                            '/portal/pending#' +
                                            (t.kind === 'waiting_item' ? 'waiting' : t.kind) +
                                            '-' +
                                            t.id
                                        }
                                    >
                                        <span className="pIcon">
                                            <FileText />
                                        </span>
                                        <div className="grow">
                                            <strong>{t.title}</strong>
                                            <small>
                                                {t.dueDate
                                                    ? portalDate(t.dueDate)
                                                    : t.kind.replaceAll('_', ' ')}
                                            </small>
                                        </div>
                                        <ChevronRight />
                                    </Link>
                                ))}
                                {!waiting.length && <p className="pEmpty">You’re all caught up.</p>}
                                {waiting.length > 3 && (
                                    <Link className="pLink" href="/portal/pending">
                                        All requests <ArrowRight />
                                    </Link>
                                )}
                            </article>
                            <article className="pPublished">
                                <h2>
                                    <BookOpen />
                                    Delivered work <small className="push">{shipped.length} items</small>
                                </h2>
                                {shipped.slice(0, 3).map((item) => (
                                    <div key={item.id} className="publishedRow">
                                        <CheckCircle2 />
                                        {item.title}
                                    </div>
                                ))}
                                {!shipped.length && <p>No deliverables shared yet.</p>}
                            </article>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

export function SharedReports({ reports }: { reports: PortalReportSummary[] }) {
    return (
        <div className="clientDesign">
            <div className="portal">
                <div className="pBody">
                    <div className="pTitle">
                        <div>
                            <h1>Search reports</h1>
                            <p>Monthly results shared by your team</p>
                        </div>
                    </div>
                    <article className="pQueue">
                        <h2>
                            Published reports <span className="counter">{reports.length}</span>
                        </h2>
                        {reports.map((r) => (
                            <Link key={r.id} className="queueLink" href={'/portal/reports/' + r.id}>
                                <span className="pIcon">
                                    <FileText />
                                </span>
                                <div className="grow">
                                    <strong>{r.title}</strong>
                                    <small>
                                        {monthLabel(r.reportMonth)} · Shared {portalDate(r.sharedAt)}
                                    </small>
                                </div>
                                <ChevronRight />
                            </Link>
                        ))}
                        {!reports.length && <p className="pEmpty">No reports shared yet.</p>}
                    </article>
                </div>
            </div>
        </div>
    );
}
