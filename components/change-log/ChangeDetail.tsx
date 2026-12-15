'use client';

import { TestEvidence } from './TestEvidence';
import { useContext } from 'react';
import { ExperienceContext } from '@/components/dashboard/ExperienceContext';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, Download, Info, MoreHorizontal } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import type { ChartMarker } from '@/lib/change-log/chart';
import { controlModeLabel } from '@/lib/change-log/control';
import { impactCsv } from '@/lib/change-log/csv';
import { addedWords, removedWords, wordDiff, type DiffToken } from '@/lib/change-log/diff';
import { overlapLabel } from '@/lib/change-log/impact';
import { formatHeadlinePct, headlineFields, pagePath } from '@/lib/change-log/list';
import { comparable } from '@/lib/change-log/metrics';
import {
    EARLY_ESTIMATE_NOTE,
    TERMS_EMPTY_COPY,
    TERMS_MISSING_NOTE,
    answerLine,
    buildResultsTable,
    changeTone,
    formatChangePercent,
    formatResultsValue,
    formatTermValue,
    notReadyCopy,
    searchTermsEmpty,
    termsHaveGaps,
} from '@/lib/change-log/results';
import { checkSchedule, type CheckDate } from '@/lib/change-log/schedule';
import { nextStep } from '@/lib/change-log/verdict';
import { afterWindow, formatDay, formatDayWithYear, formatWentLive, isIsoDay } from '@/lib/change-log/time';
import {
    CHANGE_TYPE_HINT,
    CHANGE_TYPE_LABEL,
    KPI_HINT,
    KPI_LABEL,
    SEARCH_CONSOLE_HINT,
    TREATMENT_LABEL,
    type ChangePage,
    type CheckpointRead,
    type Confounder,
    type QueryCompare,
    type RateDelta,
    type SeoChange,
    type ImpactModel,
} from '@/lib/change-log/types';
import { ptToday } from '@/lib/sync/months';
import { cn } from '@/lib/utils';

import { GroupResults } from './GroupResults';
import { ControlPages } from './ControlPages';
import { ImpactChart } from './ImpactChart';
import { TestProgressCard } from './TestProgress';
import { VerdictPill } from './VerdictPill';

type SortKey = 'query' | 'clicks' | 'impressions' | 'position';

export function ChangeDetail({
    createTask,
    change,
    impact,
    confounders,
    baselineNote,
    example,
    canEdit = true,
    markers,
    revertInitiallyOpen = false,
    today,
    onBack,
    onOpen,
    onRemove,
    onSaveControlPages,
 }: {
    createTask?: (draft: import('@/lib/dashboard/workflow').WorkDraft) => void;
    change: SeoChange;
    impact: ImpactModel;
    confounders: Confounder[];
    baselineNote: string | null;
    example: boolean;
    /** Viewers do not get Remove from log. */
    canEdit?: boolean;
    /** Other logged changes on the same page. */
    markers: ChartMarker[];
    revertInitiallyOpen?: boolean;
    /** Pacific date for the "Today" marker. Defaults to today. */
    today?: string;
    onBack: () => void;
    onOpen: (id: string) => void;
    onRemove: () => void;
    onSaveControlPages?: (urls: string[]) => Promise<void>;
}) {
    const pilot = useContext(ExperienceContext);
    const [panel, setPanel] = useState('Performance');
    const visible = (name: string) => panel === name;
    const [revertOpen, setRevertOpen] = useState(revertInitiallyOpen);
    const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'impressions', dir: 'desc' });
    const [downloadOpen, setDownloadOpen] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const head = impact.headline;
    const grouped = change.testKind === 'group';
    const queries = useMemo(() => sortQueries(impact.queries, sort), [impact.queries, sort]);
    const asOf = today && isIsoDay(today) ? today : ptToday(new Date());
    const headlinePct = head.ready ? headlineFields(head).headlinePct : null;

    function downloadCsv() {
        const blob = new Blob([impactCsv(change, impact)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${change.title.replace(/\s+/g, '-').toLowerCase()}-impact.csv`;
        link.click();
        URL.revokeObjectURL(url);
    }

    async function copyLink() {
        try {
            await navigator.clipboard?.writeText(window.location.href);
            setCopied(true);
        } catch {
            setCopied(false);
        }
    }

    function toggle(key: SortKey) {
        setSort(current => current.key === key
            ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
            : { key, dir: key === 'query' ? 'asc' : 'desc' });
    }

    const metadata = (
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                    <div>
                        <dt className="text-xs text-muted-foreground">Went live</dt>
                        <dd>{formatWentLive(change.liveAt)}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">What we&apos;re watching</dt>
                        <dd>
                            {KPI_LABEL[impact.kpi]}
                            {KPI_HINT[impact.kpi] ? <span className="text-zinc-400"> ({KPI_HINT[impact.kpi]})</span> : null}
                        </dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{grouped ? 'Pages' : 'Page'}</dt>
                        <dd className="break-all">
                            {grouped
                                ? `${change.pages.length} pages, same change`
                                : change.pages.map(page => pageLine(page)).join(', ') || '—'}
                        </dd>
                    </div>
                </dl>
    );
    const setupSection = (<>
            <section className="rounded-lg border border-border bg-card p-4">
                <h3 className="text-sm font-medium">What changed</h3>
                <WordDiff before={change.beforeText} after={change.afterText} />
            </section>

            <ControlPages change={change} wholeSite={impact.checkpoints.some(check => check.controlMode === 'sitewide')}
                onSave={canEdit && !example ? onSaveControlPages : undefined} />
    </>);
    const overlapSection = (<>
            {confounders.length > 0 && (
                <section className="rounded-lg border border-amber-300 bg-card p-4" aria-label="Overlapping changes">
                    <h3 className="text-sm font-medium">Overlapping changes</h3>
                    <p className="mt-1 text-sm text-muted-foreground">These logged changes may affect the test or its comparison.</p>
                    <ul className="mt-2 space-y-2 text-sm">
                        {confounders.map(item => (
                            <li key={item.id}>
                                <button type="button" className="font-medium text-primary" onClick={() => onOpen(item.id)}>{item.title}</button>
                                <span className="text-muted-foreground"> · {formatDayWithYear(item.liveOn)} · {overlapLabel(item.overlap)}</span>
                                {item.touchesTestPage && <span className="text-muted-foreground"> · Touched a test page</span>}
                                {item.touchesControlPage && <strong> · Touched a control page</strong>}
                                {!item.touchesTestPage && !item.touchesControlPage && <span className="text-muted-foreground"> · Other page on this site</span>}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
    </>);
    const progressSection = (<>
            <TestProgressCard liveOn={change.liveOn} finalThrough={impact.finalThrough} />
    </>);
    const checksSection = (<>
            <CheckStepper change={change} impact={impact} today={asOf} />
    </>);
    const resultsSection = (<>
            {grouped ? <GroupResults impact={impact} /> : <ResultsTable impact={impact} />}
    </>);
    const chartSection = (<>
            <section className="rounded-lg border border-border bg-card p-4">
                <ImpactChart
                    key={impact.kpi}
                    points={impact.series}
                    kpi={impact.kpi}
                    liveOn={change.liveOn}
                    finalThrough={impact.finalThrough}
                    controlLabel={impact.controlLabel}
                    lowData={impact.headline.lowData}
                    markers={markers}
                    seriesName={grouped ? 'This group' : 'This page'}
                    subject={grouped ? 'group' : 'page'}
                />
            </section>
    </>);
    const gbpSection = (<>
            {impact.gbp && <GbpResults summary={impact.gbp} checkpointDays={head.ready ? head.days : null} />}
    </>);
    const termsSection = (<>
            <SearchTerms
                queries={queries}
                context={impact.searchTermContext}
                ready={head.ready}
                empty={searchTermsEmpty(impact.queries)}
                gaps={termsHaveGaps(impact.queries)}
                onToggle={toggle}
            />
    </>);
    const actionSection = (<>
            <section className="rounded-lg border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-medium">What happens next</h3>
                    <Button type="button" size="sm" variant="outline" className="change-log-no-print" onClick={() => setRevertOpen(true)}>How to undo</Button>
                </div>
                <p className="mt-1 text-sm">{nextStep(change.changeType, head.verdict, head.controlMode)}</p>
                {revertOpen && (
                    <div className="mt-3 rounded-md bg-muted p-3 text-sm">
                        <p className="font-medium">Shows the saved steps. Doesn&apos;t change the live site.</p>
                        <p className="mt-1">{change.revertInstructions || 'No undo steps were saved.'}</p>
                        {change.backupReference && <p className="mt-1 text-muted-foreground">Saved copy of the old version: {change.backupReference}</p>}
                    </div>
                )}
            </section>
    </>);
    const recordSection = (<>
            <details className="change-log-record rounded-lg border border-border bg-card">
                <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Record details</summary>
                <div className="space-y-3 border-t border-border px-4 py-3 text-sm">
                    <div>
                        <p className="text-xs text-muted-foreground">Approved by</p>
                        <p>{change.approvedByName}</p>
                    </div>
                    <div>
                        <p className="text-xs text-muted-foreground">Saved copy of the old version</p>
                        <p>{change.backupReference || '—'}</p>
                    </div>
                    {change.pages.map(page => (
                        <div key={page.url}>
                            <p className="text-xs text-muted-foreground">{page.label || 'Page'}</p>
                            <p className="break-all">{page.url}</p>
                            {page.cmsPageId && <p>Page id {page.cmsPageId}</p>}
                            {page.cmsWidgetId && <p>Section id {page.cmsWidgetId}</p>}
                        </div>
                    ))}
                    <div>
                        <p className="text-xs text-muted-foreground">Starting point</p>
                        <p>
                            {impact.baselineReady
                                ? `${impact.baseline.daysPresent} of ${impact.baseline.daysExpected} days before ${formatDay(change.liveOn)} are saved. Numbers are final through ${formatDay(impact.finalThrough)}.`
                                : "The 28 days before this change aren't saved yet."}
                        </p>
                        {baselineNote && <p className="mt-1">{baselineNote}</p>}
                        {impact.yoyNote && (
                            <p className="mt-2">
                                {impact.yoyNote}
                                {impact.yoy?.measured ? ` Last year: ${impact.yoy.clicks} clicks from Google, ${impact.yoy.impressions} times shown in Google.` : ''}
                            </p>
                        )}
                    </div>
                    <p className="text-xs text-muted-foreground">{impact.sources.join(' · ')}. {SEARCH_CONSOLE_HINT}</p>
                </div>
            </details>
    </>);

    return (
        <div className="change-log-sheet space-y-4">
            <div className="change-log-no-print flex flex-wrap items-center justify-between gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onBack}>
                    <ChevronLeft />
                    {pilot ? 'All tests' : 'All changes'}
                </Button>
                <div className="flex flex-wrap items-center gap-2">
                    {pilot && canEdit && !example && createTask && (
                        <Button type="button" size="sm" onClick={() => createTask({
                            clientId: change.clientId,
                            title: ('Review SEO test · ' + change.title).slice(0, 140),
                            category: 'strategy',
                            tags: ['seo-test'],
                            description: [
                                change.title,
                                head.ready ? head.days + '-day check · ' + KPI_LABEL[impact.kpi] + ' · ' + head.note : 'Waiting for the first checkpoint.',
                                nextStep(change.changeType, head.verdict, head.controlMode),
                                window.location.origin + '/workspace/' + encodeURIComponent(change.clientId) + '?tab=changes&change=' + encodeURIComponent(change.id),
                            ].join('\n'),
                        })}>Create task</Button>
                    )}
                    <ActionMenu
                        menuLabel="Download"
                        open={downloadOpen}
                        onOpenChange={next => {
                            setDownloadOpen(next);
                            if (next) setMoreOpen(false);
                        }}
                        label={<><Download /> Download <ChevronDown /></>}
                    >
                        <MenuItem onClick={() => { setDownloadOpen(false); downloadCsv(); }}>Spreadsheet (CSV)</MenuItem>
                        <MenuItem onClick={() => { setDownloadOpen(false); window.print?.(); }}>Print or save as PDF</MenuItem>
                    </ActionMenu>
                    <ActionMenu
                        menuLabel="More actions"
                        open={moreOpen}
                        onOpenChange={next => {
                            setMoreOpen(next);
                            if (next) setDownloadOpen(false);
                        }}
                        label={<MoreHorizontal />}
                    >
                        <MenuItem onClick={() => { void copyLink(); }}>
                            {copied ? 'Link copied' : 'Copy link to this change'}
                        </MenuItem>
                        <MenuItem onClick={() => { setMoreOpen(false); window.print?.(); }}>Print or save as PDF</MenuItem>
                        {canEdit && !example && (
                            <MenuItem
                                destructive
                                onClick={() => {
                                    setMoreOpen(false);
                                    setConfirmOpen(true);
                                }}
                            >
                                Remove from log…
                                <span className="mt-0.5 block text-xs font-normal">Asks you to confirm first</span>
                            </MenuItem>
                        )}
                    </ActionMenu>
                </div>
            </div>

            <section className="test-heading rounded-lg border border-border bg-card p-5">
                <p className="text-xs text-muted-foreground">
                    {grouped && change.treatment
                        ? <>Group test · {TREATMENT_LABEL[change.treatment]}</>
                        : (
                            <>
                                {CHANGE_TYPE_LABEL[change.changeType]}
                                {CHANGE_TYPE_HINT[change.changeType] ? <span className="text-zinc-400"> ({CHANGE_TYPE_HINT[change.changeType]})</span> : null}
                            </>
                        )}
                    {!grouped && change.pages[0]?.label ? ` · ${change.pages[0].label}` : ''}
                    {grouped ? ` · ${change.pages.length} pages` : ''}
                </p>
                <h2 className="mt-1 text-xl font-semibold tracking-tight">{change.title}</h2>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <VerdictPill verdict={head.verdict} estimate={head.estimate} pct={headlinePct} />
                    {head.ready && <span className="text-xs text-muted-foreground">Latest: {head.days}-day check</span>}
                </div>
                <p className="mt-3 text-sm">{pilot && headlinePct != null && headlinePct !== 0
                    ? <>{head.note} {KPI_LABEL[impact.kpi]} performance was {Math.abs(headlinePct)} percentage points {headlinePct < 0 ? 'behind' : 'ahead of'} the comparison.</>
                    : answerLine(impact.kpi, impact)}</p>
                {impact.lowClickBaseline != null && (
                    <p className="mt-2 text-sm text-amber-900">
                        The saved metric is {KPI_LABEL[change.kpi]}. Google reported only {impact.lowClickBaseline} {impact.lowClickBaseline === 1 ? 'click' : 'clicks'} in the 28 days before the change.
                        {' '}The result uses impressions (times shown in Google). Clicks are shown below for context.
                    </p>
                )}
                <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{impact.causation}</span>
                </p>
                {!pilot && metadata}
            </section>

            {!pilot ? <>
            {setupSection}
            {overlapSection}

            {progressSection}
            {checksSection}
            {resultsSection}

            {chartSection}

            {gbpSection}

            {termsSection}

            {actionSection}

            {recordSection}

            </> : <>
                {overlapSection}

                {head.ready && <div className="test-read">
                    <div><small>{grouped ? 'Test group' : 'Test page'} · {KPI_LABEL[impact.kpi]}</small>
                        <strong>{moveLabel(head.pageMove) ?? 'Unavailable'}</strong></div>
                    <div><small>{head.controlMode === 'none' ? 'Comparison' : controlModeLabel(head.controlMode)}</small>
                        <strong>{head.controlMode === 'none' ? 'Unavailable' : moveLabel(head.controlMove) ?? 'Unavailable'}</strong></div>
                    <div><small>Final data through</small><strong>{formatDayWithYear(impact.finalThrough)}</strong></div>
                </div>}
                <nav className="test-nav change-log-no-print" aria-label="Test sections">
                    {['Performance','Checkpoints','Search terms','Setup'].map(name =>
                        <button key={name} aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
                </nav>
            <div className="test-panel space-y-4" hidden={!visible('Setup')}>
                <section className="rounded-lg border border-border bg-card">{metadata}</section>
                {setupSection}
                {recordSection}

            </div>
            <div className="test-panel space-y-4" hidden={!visible('Checkpoints')}>
                {progressSection}
                {checksSection}
            </div>
            <div className="test-panel space-y-4" hidden={!visible('Performance')}>
                {chartSection}
                <TestEvidence impact={impact} overlap={confounders.length > 0 || markers.length > 0} multiple={change.pages.length !== 1} />

                {resultsSection}

                {actionSection}

            </div>
            <div className="test-panel space-y-4" hidden={!visible('Search terms')}>
                {gbpSection}

                {termsSection}

            </div>
            </>}
            <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Remove this change from the log?</DialogTitle>
                        <DialogDescription>This removes the saved record only. It doesn&apos;t change the live site.</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>Cancel</Button>
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={() => {
                                setConfirmOpen(false);
                                onRemove();
                            }}
                        >
                            Remove from log
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}

function CheckStepper({ change, impact, today }: { change: SeoChange; impact: ImpactModel; today: string }) {
    const schedule = checkSchedule(change.liveOn);
    const head = impact.headline;
    return (
        <section className="rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">When we check</h3>
                <p className="text-xs text-muted-foreground">
                    Today is {formatDayWithYear(today)}. Google&apos;s numbers are final through {formatDay(impact.finalThrough)}.
                </p>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Checks start the day after the change went live.</p>
            <ol className="mt-4 grid gap-3 md:grid-cols-4">
                {impact.checkpoints.map((checkpoint, index) => {
                    const dates = schedule.find(item => item.days === checkpoint.days);
                    const current = head.ready && checkpoint.days === head.days;
                    const span = afterWindow(change.liveOn, checkpoint.days);
                    return (
                        <li
                            key={checkpoint.days}
                            data-check-days={checkpoint.days}
                            data-due={dates?.dueOn ?? ''}
                            data-ready={dates?.dataReadyOn ?? ''}
                            className={cn('rounded-lg border p-3', current ? 'border-zinc-900' : 'border-border')}
                        >
                            <div className="flex items-center gap-2">
                                <span className={cn(
                                    'flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                                    checkpoint.ready ? 'bg-zinc-900 text-white' : 'border border-dashed border-zinc-300 text-zinc-500',
                                )}
                                >
                                    {index + 1}
                                </span>
                                <p className="text-sm font-medium">{checkpoint.days} days</p>
                                {dates && isTodayStep(schedule, dates.days, today) && <span className="text-xs font-medium text-amber-800">Today</span>}
                            </div>
                            {checkpoint.ready ? (
                                <div className="mt-2 space-y-1">
                                    <VerdictPill
                                        verdict={checkpoint.verdict}
                                        estimate={checkpoint.estimate}
                                        pct={headlineFields(checkpoint).headlinePct}
                                    />
                                    <p className="text-xs text-muted-foreground">{formatDay(span.start)}–{formatDay(span.end)}</p>
                                    <ComparisonLine checkpoint={checkpoint} />
                                </div>
                            ) : (
                                <p className="mt-2 text-sm font-medium">Not ready yet</p>
                            )}
                            {dates && (
                                <p className="mt-2 text-xs text-muted-foreground">
                                    Due {formatDayWithYear(dates.dueOn)}
                                    <span className="block">Data ready ~{formatDay(dates.dataReadyOn)}</span>
                                </p>
                            )}
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}

function isTodayStep(schedule: readonly CheckDate[], days: number, today: string): boolean {
    if (!isIsoDay(today) || schedule.length === 0) return false;
    const upcoming = schedule.find(item => item.dueOn >= today) ?? schedule[schedule.length - 1];
    return upcoming.days === days;
}

function ComparisonLine({ checkpoint }: { checkpoint: CheckpointRead }) {
    const page = moveLabel(checkpoint.pageMove);
    if (!page) return null;
    const others = checkpoint.controlMode === 'none' ? null : moveLabel(checkpoint.controlMove);
    return (
        <p className="text-xs text-muted-foreground">
            {others ? `This page ${page}. ${controlModeLabel(checkpoint.controlMode)} ${others}.` : `This page ${page}.`}
        </p>
    );
}

function moveLabel(move: RateDelta | null): string | null {
    if (!move) return null;
    if (move.fromZero) return 'up from zero';
    if (move.helpful == null) return null;
    return formatHeadlinePct(move.helpful * 100);
}

function ResultsTable({ impact }: { impact: ImpactModel }) {
    const table = buildResultsTable(impact);
    const waiting = notReadyCopy(table.notReady);
    return (
        <section
            className="rounded-lg border border-border bg-card p-4"
            data-results-ready={table.ready ? 'true' : 'false'}
            data-low-data={table.lowData ? 'true' : 'false'}
        >
            <h3 className="text-sm font-medium">Before and after the change</h3>
            <p className="mt-1 text-xs text-muted-foreground">
                {table.ready
                    ? `Before is the daily average for the 28 days before this went live. After is the daily average for the ${table.days}-day check. Click rate and average position are for the whole period.`
                    : 'Before is the daily average for the 28 days before this went live. Click rate and average position are for the whole period.'}
            </p>
            {table.lowData && <p className="mt-2 text-sm text-amber-900">{EARLY_ESTIMATE_NOTE}</p>}
            {waiting && <p className="mt-2 text-sm">{waiting}</p>}
            <div className="insights-table-scroll mt-3">
                <table className="w-full min-w-[520px] text-left text-sm">
                    <thead className="text-xs text-muted-foreground">
                        <tr>
                            <th className="px-3 py-2 font-medium">Metric</th>
                            <th className="px-3 py-2 font-medium">Before</th>
                            <th className="px-3 py-2 font-medium">After</th>
                            <th className="px-3 py-2 font-medium">Change</th>
                        </tr>
                    </thead>
                    <tbody>
                        {table.rows.map(item => {
                            const tone = changeTone(item.change, item.lowerIsBetter);
                            return (
                                <tr
                                    key={item.id}
                                    data-metric={item.id}
                                    data-watched={item.watched ? 'true' : 'false'}
                                    className={cn('border-t border-border', item.watched && 'font-semibold')}
                                >
                                    <th scope="row" className="px-3 py-2 text-left font-medium">
                                        {item.watched && <span className="sr-only">Watching this. </span>}
                                        {item.label}
                                        {item.note && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{item.note}</span>}
                                    </th>
                                    <td className="px-3 py-2 tabular-nums">{formatResultsValue(item.kind, item.before)}</td>
                                    <td className="px-3 py-2 tabular-nums">
                                        {table.ready ? formatResultsValue(item.kind, item.after) : 'Not ready yet'}
                                    </td>
                                    <td className={cn('px-3 py-2 tabular-nums', tone === 'good' && 'text-green-800', tone === 'bad' && 'text-red-800')}>
                                        {formatChangePercent(item.change)}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

function GbpResults({ summary, checkpointDays }: {
    summary: NonNullable<ImpactModel['gbp']>;
    checkpointDays: CheckpointRead['days'] | null;
}) {
    const rows = [
        { kpi: 'clicks', label: 'Clicks per day', kind: 'daily' },
        { kpi: 'impressions', label: 'Impressions per day', kind: 'daily' },
        { kpi: 'avg_position', label: 'Average Google position', kind: 'position' },
    ] as const;
    return (
        <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="text-sm font-medium">Google Business Profile link</h3>
            <p className="mt-1 text-xs text-muted-foreground">
                Search Console data for the tagged link. Excluded from the verdict. Analytics counts these visits under the same landing page.
            </p>
            <div className="insights-table-scroll mt-3">
                <table className="w-full min-w-[360px] text-left text-sm">
                    <thead className="text-xs text-muted-foreground">
                        <tr>
                            <th scope="col" className="px-3 py-2 font-medium">Metric</th>
                            <th scope="col" className="px-3 py-2 font-medium">Before ({summary.before.daysPresent} saved days)</th>
                            <th scope="col" className="px-3 py-2 font-medium">
                                {checkpointDays == null ? 'After so far' : `After (${checkpointDays}-day check)`}
                                <span className="block">{summary.after.daysPresent} saved days</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(({ kpi, label, kind }) => (
                            <tr key={kpi} className="border-t border-border">
                                <th scope="row" className="px-3 py-2 font-medium">{label}</th>
                                <td className="px-3 py-2 tabular-nums">{formatResultsValue(kind, comparable(kpi, summary.before))}</td>
                                <td className="px-3 py-2 tabular-nums">{formatResultsValue(kind, comparable(kpi, summary.after))}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

function WordDiff({ before, after }: { before: string; after: string }) {
    const tokens = wordDiff(before, after);
    const removed = removedWords(tokens);
    const added = addedWords(tokens);
    if (!before.trim() && !after.trim()) {
        return <p className="mt-2 text-sm text-muted-foreground">No before or after text was saved.</p>;
    }
    return (
        <div className="mt-3 space-y-3 text-sm">
            <div>
                <p className="text-xs text-muted-foreground">Before</p>
                <p className="mt-1 leading-6">
                    {before.trim()
                        ? <DiffLine tokens={tokens.filter(token => token.kind === 'same' || token.kind === 'removed' || (token.kind === 'moved' && token.before))} side="before" />
                        : <span className="text-muted-foreground">Nothing saved for the old wording.</span>}
                </p>
            </div>
            <div>
                <p className="text-xs text-muted-foreground">After</p>
                <p className="mt-1 leading-6">
                    {after.trim()
                        ? <DiffLine tokens={tokens.filter(token => token.kind === 'same' || token.kind === 'added' || (token.kind === 'moved' && token.after))} side="after" />
                        : <span className="text-muted-foreground">Nothing saved for the new wording.</span>}
                </p>
            </div>
            {(removed.length > 0 || added.length > 0) && (
                <p className="flex flex-wrap items-center gap-2 text-xs">
                    {removed.length > 0 && (
                        <>
                            <span className="text-muted-foreground">Removed</span>
                            {removed.map((word, index) => (
                                <span key={`removed-${index}`} className="rounded bg-red-50 px-1.5 py-0.5 text-red-800 line-through">{word}</span>
                            ))}
                        </>
                    )}
                    {added.length > 0 && (
                        <>
                            <span className="text-muted-foreground">Added</span>
                            {added.map((word, index) => (
                                <span key={`added-${index}`} className="rounded bg-green-50 px-1.5 py-0.5 text-green-900">{word}</span>
                            ))}
                        </>
                    )}
                </p>
            )}
        </div>
    );
}

function DiffLine({ tokens, side }: { tokens: DiffToken[]; side: 'before' | 'after' }) {
    return (
        <>
            {tokens.map((token, index) => {
                const text = side === 'before' ? token.before : token.after;
                const marked = side === 'before' ? token.kind === 'removed' : token.kind === 'added';
                return (
                    <span
                        key={`${side}-${index}`}
                        className={marked
                            ? side === 'before'
                                ? 'text-red-800 line-through'
                                : 'rounded bg-green-100 px-0.5 text-green-900'
                            : undefined}
                    >
                        {index > 0 ? ' ' : ''}{text}
                    </span>
                );
            })}
        </>
    );
}

function pageLine(page: ChangePage): string {
    const path = pagePath(page.url, page.label);
    if (page.label && path !== page.label) return `${path} (${page.label})`;
    return path || page.url;
}

function ActionMenu({
    label,
    menuLabel,
    open,
    onOpenChange,
    children,
}: {
    label: ReactNode;
    menuLabel: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    children: ReactNode;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const focusEdge = useRef<'first' | 'last'>('first');
    useEffect(() => {
        if (!open) return;
        const items = menuItems(menuRef.current);
        (focusEdge.current === 'last' ? items[items.length - 1] : items[0])?.focus();
    }, [open]);
    useEffect(() => {
        if (!open) return;
        function onPointer(event: MouseEvent) {
            if (!ref.current?.contains(event.target as Node)) onOpenChange(false);
        }
        function onKey(event: KeyboardEvent) {
            if (event.key === 'Escape') {
                onOpenChange(false);
                triggerRef.current?.focus();
            }
        }
        document.addEventListener('mousedown', onPointer);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onPointer);
            document.removeEventListener('keydown', onKey);
        };
    }, [open, onOpenChange]);

    function onTriggerKey(event: ReactKeyboardEvent<HTMLButtonElement>) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        focusEdge.current = event.key === 'ArrowUp' ? 'last' : 'first';
        onOpenChange(true);
    }

    function onMenuKey(event: ReactKeyboardEvent<HTMLDivElement>) {
        const items = menuItems(menuRef.current);
        if (items.length === 0) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            onOpenChange(false);
            triggerRef.current?.focus();
            return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home'
            ? 0
            : event.key === 'End'
                ? items.length - 1
                : event.key === 'ArrowUp'
                    ? (current <= 0 ? items.length - 1 : current - 1)
                    : (current < 0 || current >= items.length - 1 ? 0 : current + 1);
        items[next]?.focus();
    }

    return (
        <div ref={ref} className="relative">
            <Button
                ref={triggerRef}
                type="button"
                variant="outline"
                size="sm"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={menuLabel}
                data-menu={menuLabel === 'Download' ? 'download' : 'more'}
                onClick={() => {
                    focusEdge.current = 'first';
                    onOpenChange(!open);
                }}
                onKeyDown={onTriggerKey}
            >
                {label}
            </Button>
            {open && (
                <div
                    ref={menuRef}
                    role="menu"
                    aria-label={menuLabel}
                    className="absolute right-0 z-30 mt-1 min-w-56 rounded-md border border-border bg-card p-1 shadow-md"
                    onKeyDown={onMenuKey}
                >
                    {children}
                </div>
            )}
        </div>
    );
}

function menuItems(menu: HTMLElement | null): HTMLButtonElement[] {
    return [...menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []];
}

function MenuItem({
    children,
    onClick,
    destructive = false,
}: {
    children: ReactNode;
    onClick: () => void;
    destructive?: boolean;
}) {
    return (
        <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={cn('block w-full rounded-sm px-3 py-2 text-left text-sm hover:bg-muted', destructive && 'font-medium text-destructive')}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function SearchTerms({
    queries,
    context,
    ready,
    empty,
    gaps,
    onToggle,
}: {
    queries: QueryCompare[];
    context?: ImpactModel['searchTermContext'];
    ready: boolean;
    empty: 'none' | 'unmeasured' | null;
    gaps: boolean;
    onToggle: (key: SortKey) => void;
}) {
    return (
        <section className="rounded-lg border border-border bg-card" data-terms-empty={empty ?? 'false'}>
            <div className="flex items-center justify-between gap-3 px-4 py-3">
                <h3 className="text-sm font-medium">Search terms people used</h3>
                <p className="text-xs text-muted-foreground">Only some terms. Google hides some searches.</p>
            </div>
            {empty ? (
                <p className="px-4 pb-4 text-sm text-muted-foreground">{TERMS_EMPTY_COPY[empty]}</p>
            ) : (
                <div className="insights-table-scroll">
                    <table className="w-full min-w-[640px] text-left text-sm">
                        <thead className="text-xs text-muted-foreground">
                            <tr>
                                <SortHead label="Search term" onClick={() => onToggle('query')} />
                                <SortHead label="Clicks from Google" onClick={() => onToggle('clicks')} />
                                <SortHead label="Times shown in Google" onClick={() => onToggle('impressions')} />
                                <SortHead label="Average Google position" onClick={() => onToggle('position')} />
                            </tr>
                        </thead>
                        <tbody>
                            {queries.map(query => (
                                <tr key={query.query} className="border-t border-border">
                                    <td className="px-4 py-2">{query.query}</td>
                                    <td className="px-4 py-2 tabular-nums">{formatTermValue(query.beforeClicks)} → {formatTermValue(query.afterClicks)}</td>
                                    <td className="px-4 py-2 tabular-nums">{formatTermValue(query.beforeImpressions)} → {formatTermValue(query.afterImpressions)}</td>
                                    <td className="px-4 py-2 tabular-nums">{formatTermValue(query.beforePosition)} → {formatTermValue(query.afterPosition)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {!empty && !ready && (
                <p className="px-4 py-3 text-xs text-muted-foreground">The numbers after this went live aren&apos;t ready yet. {TERMS_MISSING_NOTE}</p>
            )}
            {!empty && ready && gaps && (
                <p className="px-4 py-3 text-xs text-muted-foreground">{TERMS_MISSING_NOTE}</p>
            )}
            {context && context.warnings.length > 0 && (
                <div className="space-y-2 border-t border-border px-4 py-3 text-sm">
                    <h4 className="font-medium">Check your tracked terms</h4>
                    <ul className="space-y-2">
                        {context.warnings.map(warning => (
                            <li key={warning.query}>
                                <p className="font-medium">{warning.query}</p>
                                {(warning.before != null || warning.after != null) && (
                                    <p className="text-muted-foreground">
                                        Very few impressions reported for this test.
                                        {warning.before != null && ` ${warning.before} before the change.`}
                                        {warning.after != null && ` ${warning.after} after the change.`}
                                    </p>
                                )}
                                {warning.betterPages.map(page => (
                                    <p key={page.period} className="text-muted-foreground">
                                        {page.pagePosition == null ? (
                                            <>The test page didn&apos;t show for this search {page.period} the change. {pagePath(page.url, '')} ranks about #{page.position}.</>
                                        ) : (
                                            <>
                                                {pagePath(page.url, '')} ranks higher for this term {page.period} the change
                                                {' '}(position {page.position} compared with {page.pagePosition} for the test).
                                                {' '}The pages may be competing for the same search.
                                            </>
                                        )}
                                    </p>
                                ))}
                            </li>
                        ))}
                    </ul>
                    {context.suggestions.length > 0 && (
                        <>
                            <h4 className="font-medium">Other terms to track</h4>
                            <p className="text-muted-foreground">Terms that showed the test page in Google before the change.</p>
                            <ul className="list-disc pl-5">
                                {context.suggestions.map(term => (
                                    <li key={term.query}>
                                        {term.query} · {term.impressions} impressions
                                        {term.position != null && ` · average position ${term.position}`}
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            )}
        </section>
    );
}

function SortHead({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <th className="px-4 py-2 font-medium">
            <button type="button" onClick={onClick} className="hover:text-foreground">{label}</button>
        </th>
    );
}

function compareDelta(a: number | null, b: number | null, dir: 1 | -1): number {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a - b) * dir;
}

function sortQueries(rows: QueryCompare[], sort: { key: SortKey; dir: 'asc' | 'desc' }): QueryCompare[] {
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
        const value = sort.key === 'query'
            ? a.query.localeCompare(b.query) * dir
            : sort.key === 'clicks'
                ? compareDelta(a.clicksDelta, b.clicksDelta, dir)
                : sort.key === 'impressions'
                    ? compareDelta(a.impressionsDelta, b.impressionsDelta, dir)
                    : compareDelta(a.positionDelta, b.positionDelta, dir);
        return value;
    });
}
