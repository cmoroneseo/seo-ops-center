'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import { Card } from '@/components/ui/card';
import { REPORT_PRINT_CSS } from '@/lib/reports/print-style';
import type { SemrushPositionLocation } from '@/lib/reports/position-tracking-semrush';
import type { buildSemrushReport } from '@/lib/reports/position-tracking-semrush-summary';
import { KeywordTable } from './KeywordTable';

type Report = ReturnType<typeof buildSemrushReport>;

const number = new Intl.NumberFormat('en-US');
const stats = [
    ['keywords', 'Keywords tracked', ''],
    ['improved', 'Improved', 'text-emerald-700 dark:text-emerald-400'],
    ['declined', 'Declined', 'text-rose-700 dark:text-rose-400'],
    ['unchanged', 'Unchanged', ''],
    ['averagePosition', 'Average position', ''],
    ['top3', 'In the top 3', ''],
    ['top10', 'In the top 10', ''],
] as const;

// A normal-flow print area lets the browser paginate long keyword tables.
const printCss = REPORT_PRINT_CSS + `
@media print {
    @page { size: Letter; margin: 0; }
    html:has(#report-print-area.semrush-print) { color-scheme: light !important; background: white !important; }
    body:has(#report-print-area.semrush-print) :not(script, style):not(:has(#report-print-area.semrush-print)):not(#report-print-area.semrush-print, #report-print-area.semrush-print *) {
        display: none !important;
    }
    body:has(#report-print-area.semrush-print) :has(#report-print-area.semrush-print) {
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
        background: white !important;
    }
    #report-print-area.semrush-print { position: static; background: white !important; color: black; max-width: none; padding: 0.6in !important; }
    #report-print-area.semrush-print .semrush-inactive-location { display: block !important; }
    #report-print-area.semrush-print [data-slot="table-container"] { overflow: visible; }
    #report-print-area.semrush-print thead { display: table-header-group; break-after: avoid; }
    #report-print-area.semrush-print table { min-width: 0; break-before: avoid; }
    #report-print-area.semrush-print tr, #report-print-area.semrush-print .semrush-summary-card { break-inside: avoid; }
    #report-print-area.semrush-print h3 { break-after: avoid; }
    #report-print-area.semrush-print h3 + div { break-before: avoid; }
    #report-print-area.semrush-print [data-slot="badge"],
    #report-print-area.semrush-print .semrush-summary-card {
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
    }
}
`;

export function SemrushReportView({ report, locations, dateLabel, prepared, print = false }: {
    report: Report;
    locations: readonly SemrushPositionLocation[];
    dateLabel: string;
    prepared: string;
    print?: boolean;
}) {
    const id = useId();
    const [selected, setSelected] = useState<string | null>(null);
    const tabs = [{ id: null, label: 'All locations' }, ...locations.map(({ campaign }) => ({
        id: campaign.id, label: campaign.location ?? campaign.title,
    }))];
    const active = tabs.findIndex(tab => tab.id === selected);
    const activeIndex = active === -1 ? 0 : active;
    const multiple = locations.length > 1;
    const tabId = (index: number) => `${id}-tab-${index}`;
    const panelId = (index: number) => `${id}-panel-${index}`;

    function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
        const last = tabs.length - 1;
        const next = { ArrowLeft: index === 0 ? last : index - 1, ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setSelected(tabs[next].id);
        document.getElementById(tabId(next))?.focus();
    }

    return (
        <article id="report-print-area" className={`semrush-print min-w-0 space-y-5 ${print ? 'mx-auto max-w-[7.3in] bg-white p-5' : ''}`}>
            <style>{printCss}</style>
            <header className="space-y-1">
                <h2 className="text-2xl font-semibold tracking-tight">{report.clientName}</h2>
                {report.site && <p className="text-sm text-muted-foreground">{report.site}</p>}
                <p className="text-sm text-muted-foreground">{tabs.slice(1).map(tab => tab.label).join(' · ')}</p>
                <p className="text-sm font-medium">{dateLabel}</p>
                <p className={`text-xs text-muted-foreground ${print ? '' : 'print-only'}`}>Prepared {prepared}</p>
            </header>
            <dl aria-label="Keyword rankings summary" className={`grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4 ${print ? '' : 'xl:grid-cols-7'}`}>
                {stats.map(([key, label, tint]) => (
                    <Card key={key} className="semrush-summary-card rounded-xl border-border bg-card p-3 shadow-none print:bg-white">
                        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                        <dd className={`mt-1 text-2xl font-semibold tabular-nums ${tint}`}>{report.overall[key] == null ? '—' : number.format(report.overall[key])}</dd>
                        {key === 'averagePosition' && <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">Keywords not ranking count as 100</p>}
                    </Card>
                ))}
            </dl>
            {multiple && !print && (
                <>
                    <div role="tablist" aria-label="Report locations" className="print-hidden flex gap-1 overflow-x-auto border-b border-border">
                        {tabs.map((tab, index) => (
                            <button key={tab.id ?? 'overview'} id={tabId(index)} type="button" role="tab" tabIndex={activeIndex === index ? 0 : -1}
                                aria-selected={activeIndex === index} aria-controls={panelId(index)} onClick={() => setSelected(tab.id)} onKeyDown={event => navigate(event, index)}
                                className="shrink-0 border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-selected:border-primary aria-selected:font-medium aria-selected:text-foreground"
                                title={index ? report.sections[index - 1].label : undefined}>
                                {tab.label}
                            </button>
                        ))}
                    </div>
                    <div id={panelId(0)} role="tabpanel" aria-labelledby={tabId(0)} tabIndex={0} hidden={activeIndex !== 0} className="print-hidden">
                        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                            {report.sections.map((section, index) => (
                                <li key={locations[index].campaign.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                                    <p className="text-sm font-medium">{section.label}</p>
                                    <p className="text-xs tabular-nums text-muted-foreground">
                                        {number.format(section.summary.keywords)} keywords · {number.format(section.summary.improved)} improved · {number.format(section.summary.declined)} declined
                                    </p>
                                </li>
                            ))}
                        </ul>
                    </div>
                </>
            )}
            {report.sections.map((section, index) => {
                const tabbed = multiple && !print;
                const inactive = tabbed && activeIndex !== index + 1;
                return (
                    <section key={locations[index].campaign.id} id={tabbed ? panelId(index + 1) : undefined}
                        role={tabbed ? 'tabpanel' : undefined} aria-labelledby={tabbed ? tabId(index + 1) : undefined}
                        tabIndex={tabbed ? 0 : undefined} className={inactive ? 'semrush-inactive-location hidden' : undefined}>
                        <h3 className="mb-2 text-sm font-semibold">{section.label}</h3>
                        <div className="rounded-xl border border-border bg-card print:bg-white">
                            {section.rows.length
                                ? <KeywordTable rows={section.rows} label={section.label} />
                                : <p className="p-4 text-sm text-muted-foreground">No rankings for this location.</p>}
                        </div>
                        {locations[index].truncated && <p className="mt-2 text-xs text-muted-foreground">This location shows the first 1,000 keywords.</p>}
                    </section>
                );
            })}
            <p className="text-xs text-muted-foreground">A dash means Semrush has no ranking for that date.</p>
        </article>
    );
}
