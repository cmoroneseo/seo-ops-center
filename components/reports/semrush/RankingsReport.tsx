'use client';

import type { ReactNode } from 'react';
import { Inter } from 'next/font/google';
import Image from 'next/image';
import { MapPin } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { safeReportUrl } from '@/lib/reports/position-tracking';
import type { buildSemrushReport } from '@/lib/reports/position-tracking-semrush-summary';
import { averagePositionTrend, changeDisplay, checkDayLabel, columnDate, reportSubtitle } from '@/lib/reports/position-tracking-semrush-ui';

const inter = Inter({ subsets: ['latin'], weight: ['400', '600', '700'] });
const number = new Intl.NumberFormat('en-US');
const tones = {
    up: 'text-emerald-700 dark:text-emerald-400',
    down: 'text-rose-700 dark:text-rose-400',
    same: 'text-muted-foreground',
    muted: 'text-muted-foreground',
};
const emptyLocation = 'No keywords are tracked for this location.';

function printCss() {
    return `
@media print {
    @page {
        size: A4;
        margin: 0;
        @top-left { content: none; }
        @top-center { content: none; }
        @top-right { content: none; }
        @bottom-left { content: none; }
        @bottom-center { content: none; }
        @bottom-right { content: none; }
    }
    @page :first {
        @top-left { content: none; }
        @top-center { content: none; }
        @top-right { content: none; }
        @bottom-left { content: none; }
        @bottom-center { content: none; }
        @bottom-right { content: none; }
    }
    html:has(#report-print-area.rankings-print), body:has(#report-print-area.rankings-print) { color-scheme: light !important; background: transparent !important; }
    body:has(#report-print-area.rankings-print) :not(script, style):not(:has(#report-print-area.rankings-print)):not(#report-print-area.rankings-print, #report-print-area.rankings-print *) {
        display: none !important;
    }
    body:has(#report-print-area.rankings-print) :has(#report-print-area.rankings-print) {
        display: block !important;
        position: static !important;
        overflow: visible !important;
        height: auto !important;
        max-height: none !important;
        width: auto !important;
        max-width: none !important;
        padding: 0 !important;
        margin: 0 !important;
        transform: none !important;
        background: transparent !important;
        border: 0 !important;
        box-shadow: none !important;
    }
    #report-print-area.rankings-print {
        display: block !important;
        color: #333;
        background: white;
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
    }
    .rankings-cover {
        text-align: center;
        break-after: page;
        padding: 2.45in 0.45in 1in;
        position: relative;
        height: 11.69in;
        box-sizing: border-box;
        background: white;
        z-index: 2;
    }
    .rankings-cover img { width: 2.95in; height: auto; margin: 0 auto; }
    .rankings-cover h2 { margin-top: 1.85in; font-size: 33pt; font-weight: 400; line-height: 1.2; }
    .rankings-cover p { font-size: 15pt; color: #888; margin-top: 0.05in; }
    .rankings-cover .rankings-generated {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0.45in;
        font: 10pt Inter, Arial, sans-serif;
        color: #999;
    }
    .rankings-sheets {
        position: relative;
        padding: 0.9in 0.45in 0.75in;
    }
    .rankings-mark {
        position: absolute;
        top: 0.35in;
        left: 0.45in;
        width: 0.27in;
        height: auto;
    }
    .rankings-footer-date {
        position: fixed;
        left: 0.45in;
        bottom: 0.35in;
        font: 8pt Inter, Arial, sans-serif;
        color: #555;
        z-index: 1;
        background: white;
        padding-right: 0.2in;
    }
    .rankings-print section { break-inside: avoid-page; }
    .rankings-print section + section { margin-top: 0.18in; }
    .rankings-print h3 { break-after: avoid; break-inside: avoid; font-size: 10.5pt; font-weight: 700; margin: 0.12in 0 0.16in; }
    .rankings-print h3 span { font-weight: 600; margin-left: 0.06in; }
    .rankings-print h3 small { display: block; font-size: 8.5pt; color: #555; margin-bottom: 0.04in; }
    .rankings-print table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 7.5pt; break-before: avoid; }
    .rankings-print thead { display: table-header-group; break-after: avoid; }
    .rankings-print tr { break-inside: avoid; }
    .rankings-print th, .rankings-print td { text-align: center; }
    .rankings-print th { font-weight: 400; }
    .rankings-print th:first-child[rowspan], .rankings-print td:first-child { text-align: left; }
    .rankings-print th[rowspan] { vertical-align: bottom; border-bottom: 1px solid #aaa; }
    .rankings-print th[colspan] { font-weight: 700; border-bottom: 1px solid #ddd; }
    .rankings-print thead tr:last-child { border-bottom: 1px solid #aaa; }
    .rankings-print tbody tr { height: 0.333in; border-bottom: 1px solid #e5e5e5; }
    .rankings-print tbody td + td { border-left: 1px solid #e5e5e5; }
    .rankings-print .end-position { background: #f0f7fd; }
    .rankings-print .rank { font-weight: 700; color: #1e90d6; }
    .rankings-print .unranked { font-size: 6pt; font-weight: 400; color: #888; letter-spacing: -0.02em; white-space: nowrap; }
    .rankings-print .rank svg { display: inline-block; width: 7px; height: 10px; margin-left: 3px; vertical-align: -1px; }
    .rankings-print .diff-up { color: #3a9b3a; }
    .rankings-print .diff-down { color: #e0393e; }
    .rankings-print .diff-same, .rankings-print .diff-muted { color: #aaa; }
}
`;
}

function PrintPin() {
    return (
        <svg viewBox="0 0 10 14" aria-hidden="true">
            <path fill="#111" fillRule="evenodd" d="M5 0a5 5 0 0 1 5 5c0 3.6-5 9-5 9S0 8.6 0 5a5 5 0 0 1 5-5Zm0 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />
        </svg>
    );
}

function Position({ value, map, print = false }: { value: number | null; map: boolean; print?: boolean }) {
    if (value === null) return <span className={print ? 'unranked' : 'text-muted-foreground'}>Not in the top 100</span>;
    return (
        <span className={print ? 'rank' : 'inline-flex items-center gap-1 tabular-nums'}>
            {value}
            {map && <>{print ? <PrintPin /> : <MapPin className="size-3.5" aria-hidden="true" />}<span className="sr-only"> (in map results)</span></>}
        </span>
    );
}

export function RankingsReport({ report, generated, controls, fallback, truncatedIds }: {
    report: ReturnType<typeof buildSemrushReport> | null;
    generated: string;
    controls: ReactNode;
    fallback?: ReactNode;
    truncatedIds?: readonly string[];
}) {
    if (!report) {
        return (
            <>
                <div className="space-y-4 print:hidden">
                    {controls}
                    {fallback}
                </div>
            </>
        );
    }
    const { clientName, site, priorDate, currentDate, sections } = report;
    const subtitle = reportSubtitle(priorDate, currentDate);
    const rows = sections.flatMap(section => section.rows);
    const trend = averagePositionTrend(rows);
    const showVolume = rows.some(row => row.volume !== null);
    const multiple = sections.length > 1;

    return (
        <>
            <div className="space-y-4 print:hidden">
                <h2 className="text-xl font-semibold tracking-tight">{clientName} · {subtitle}</h2>
                {controls}
                {trend.length >= 2 && (
                    <figure className="rounded-xl border border-border bg-card p-4">
                        <h3 className="text-sm font-semibold">Average position</h3>
                        <div className="mt-4 h-56 min-w-0">
                            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                                <LineChart data={trend} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
                                    <CartesianGrid vertical={false} stroke="var(--border)" />
                                    <XAxis dataKey="date" tickFormatter={checkDayLabel} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={22} />
                                    <YAxis reversed allowDecimals={false} domain={[(min: number) => Math.max(1, Math.floor((min - 1) / 5) * 5), (max: number) => Math.min(100, Math.ceil((max + 1) / 5) * 5)]} tickCount={5} width={35} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                                    <Tooltip content={({ active, label, payload }) => active && typeof label === 'string' && payload?.length
                                        ? <div className="rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-sm">{checkDayLabel(label)}: {payload[0].value}</div>
                                        : null} />
                                    <Line type="linear" dataKey="position" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
                                </LineChart>
                            </ResponsiveContainer>
                        </div>
                        <figcaption className="mt-2 text-xs text-muted-foreground">Keywords not in the top 100 count as 100.</figcaption>
                    </figure>
                )}
                {sections.map(section => (
                    <section key={section.id} className="min-w-0 rounded-xl border border-border bg-card">
                        <h3 className="px-4 py-3 text-sm font-semibold">
                            {multiple && <span className="mb-1 block text-xs text-muted-foreground">{section.label}</span>}
                            Rankings overview{' '}
                            <span className="font-normal text-muted-foreground">{section.rows.length ? '1–' : ''}{number.format(section.rows.length)} ({number.format(section.rows.length)})</span>
                        </h3>
                        {section.rows.length ? (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="border-y border-border bg-muted/40 text-xs text-muted-foreground">
                                        <tr className="[&>th]:px-3 [&>th]:py-2.5 [&>th]:font-medium">
                                            <th scope="col" className="w-[35%]">Keyword</th>
                                            <th scope="col" className="whitespace-nowrap text-center">Pos. {checkDayLabel(priorDate)}</th>
                                            <th scope="col" className="whitespace-nowrap bg-muted text-center" aria-sort="ascending">Pos. {checkDayLabel(currentDate)} ▲</th>
                                            <th scope="col" className="text-center">Diff</th>
                                            {showVolume && <th scope="col" className="text-right">Vol.</th>}
                                            <th scope="col">URL</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border">
                                        {section.rows.map(row => {
                                            const change = changeDisplay(row);
                                            const text = change.text.replace(/^\+/, '↑').replace(/^−/, '↓');
                                            const url = safeReportUrl(row.url);
                                            return (
                                                <tr key={row.keyword} className="[&>td]:px-3 [&>td]:py-2.5">
                                                    <td>{row.keyword}</td>
                                                    <td className="whitespace-nowrap text-center"><Position value={row.priorPosition} map={row.priorLocalPack} /></td>
                                                    <td className="whitespace-nowrap text-center"><Position value={row.position} map={row.localPack} /></td>
                                                    <td className={`whitespace-nowrap text-center tabular-nums ${tones[change.tone]}`}>{text}</td>
                                                    {showVolume && <td className="text-right tabular-nums">{row.volume === null ? '—' : number.format(row.volume)}</td>}
                                                    <td className="text-muted-foreground">{url ? <a href={url} title={url} className="block max-w-64 truncate text-primary hover:underline" target="_blank" rel="noopener noreferrer">{url}</a> : '—'}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : <p className="border-t px-4 py-3 text-sm text-muted-foreground">{emptyLocation}</p>}
                        {truncatedIds?.includes(section.id) && <p className="border-t px-4 py-3 text-xs text-muted-foreground">This location shows the first 1,000 keywords.</p>}
                    </section>
                ))}
                {rows.some(row => row.priorLocalPack || row.localPack) && (
                    <p className="text-xs text-muted-foreground">Map pin: the business showed in Google&apos;s map results for that keyword.</p>
                )}
            </div>
            <article id="report-print-area" className={`rankings-print hidden print:block ${inter.className}`}>
                <style>{printCss()}</style>
                <header className="rankings-cover">
                    <Image src="/brand/meg-logo.png" alt="Marketing Empire Group" width={569} height={227} loading="eager" unoptimized />
                    <h2>{clientName}</h2>
                    <p>{subtitle}</p>
                    <p className="rankings-generated">{generated}</p>
                </header>
                <p className="rankings-footer-date">{generated}</p>
                <div className="rankings-sheets">
                    <Image src="/brand/meg-mark.png" alt="" width={134} height={221} className="rankings-mark" loading="eager" unoptimized />
                {sections.map(section => (
                    <section key={section.id}>
                        <h3>
                            {multiple && <small>{section.label}</small>}
                            Keyword Rankings &nbsp;<span>{section.rows.length ? '1 - ' : ''}{section.rows.length} ({section.rows.length})</span>
                        </h3>
                        {section.rows.length ? (
                            <table>
                                <colgroup><col style={{ width: '52%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /></colgroup>
                                <thead>
                                    <tr><th rowSpan={2} scope="col">Keyword</th><th colSpan={2} scope="colgroup">{site}</th><td /></tr>
                                    <tr><th scope="col">{columnDate(priorDate)}</th><th scope="col" className="end-position">{columnDate(currentDate)} ▲</th><th scope="col">Diff</th></tr>
                                </thead>
                                <tbody>
                                    {section.rows.map((row, index) => {
                                        const change = changeDisplay(row);
                                        return (
                                            <tr key={row.keyword}>
                                                <td>{index + 1}. {row.keyword}</td>
                                                <td><Position value={row.priorPosition} map={row.priorLocalPack} print /></td>
                                                <td className="end-position"><Position value={row.position} map={row.localPack} print /></td>
                                                <td className={`diff-${change.tone}`}>{change.text}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        ) : <p className="text-xs">{emptyLocation}</p>}
                    </section>
                ))}
                </div>
            </article>
        </>
    );
}
