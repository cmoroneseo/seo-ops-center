'use client';

import { ChevronDown, FileText, Info, X } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type MouseEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { daysBetweenDates } from '@/lib/deliverables-timeline/months';
import { IMPORT_LABEL, type ContentType, type Stage, type Timeline, type TimelineMonth } from '@/lib/deliverables-timeline/types';
import { cn } from '@/lib/utils';

const visibleMonths = 6;
const dateFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDateFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dateLabel = (date: string, full = false) => (full ? fullDateFormatter : dateFormatter).format(new Date(`${date}T00:00:00Z`));
const monthRange = (month: TimelineMonth) => `${dateLabel(month.start)} – ${dateLabel(month.end)}`;

const contentLabels: Record<ContentType, string> = {
    blog: 'Blog', service_page: 'Service page', product_page: 'Product page', about_page: 'About page',
    faq: 'FAQ', seo_optimization: 'SEO optimization', other: 'Other',
};
const stageLabels: Record<Stage, string> = {
    brief: 'Brief', draft: 'Draft', approved: 'Approved', delivered: 'Delivered', published: 'Published',
    waived: 'Waived', unknown: 'Unknown',
};

const ticks = {
    live: { label: 'Live', className: 'bg-[#15803D]' },
    delivered: {
        label: 'Delivered, not live',
        className: 'border border-[#b45309] bg-[repeating-linear-gradient(135deg,#b45309_0px,#b45309_3px,#fffbeb_3px,#fffbeb_5px)]',
    },
    pending: { label: 'Not delivered yet', className: 'border border-muted-foreground bg-transparent' },
} as const;

function counts(month: TimelineMonth) {
    return {
        live: month.pieces.filter(piece => piece.stage === 'published').length,
        delivered: month.pieces.filter(piece => piece.stage === 'delivered').length,
        slots: Math.max(month.owed ?? 0, month.pieces.length),
    };
}

function monthLabel(month: TimelineMonth, current: boolean) {
    const { live, delivered, slots } = counts(month);
    return `Month ${month.number}${current ? ', current month' : ''}, ${monthRange(month)}, ${live} live, ${delivered} delivered not live, ${slots - live - delivered} not delivered`;
}

function statusLine(month: TimelineMonth) {
    const { live, delivered } = counts(month);
    if (month.owed === null && month.pieces.some(piece => piece.origin === 'import')) return 'Imported history';
    const stages = [live ? (month.pieces.length === 1 ? 'Published' : `${live} published`) : '',
        delivered ? (month.pieces.length === 1 ? 'Delivered · not live' : `${delivered} delivered · not live`) : ''];
    if (live || delivered) return stages.filter(Boolean).join(' · ');
    if (month.pieces.length) return month.pieces.length === 1 ? stageLabels[month.pieces[0].stage] : `${month.pieces.length} pieces`;
    return month.owed === 0 ? 'Nothing owed' : month.owed === null ? 'Owed unknown' : 'Not started';
}

const focusClass = 'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

function CurrentBadge() {
    return <span className="ml-1.5 rounded bg-foreground px-1.5 py-px text-[10px] font-semibold text-card">Now</span>;
}

function MonthStrip({ months, openMonth }: { months: TimelineMonth[]; openMonth: (month: TimelineMonth, event: MouseEvent<HTMLButtonElement>) => void }) {
    const currentNumber = months.at(-1)?.number;
    return <div className="mt-5">
        <div role="group" aria-label="Contract month strip" className="flex gap-2 overflow-x-auto px-1 pb-2">
            {months.map(month => {
                const { slots } = counts(month);
                const current = month.number === currentNumber;
                return <button type="button" key={month.start} aria-label={monthLabel(month, current)}
                    className={cn('min-h-11 min-w-[52px] flex-1 shrink-0 rounded px-0.5 text-left', focusClass)}
                    onClick={event => openMonth(month, event)}>
                    <span aria-hidden className="mb-1 block whitespace-nowrap text-xs font-semibold text-muted-foreground">
                        M{month.number}{current && <CurrentBadge />}
                    </span>
                    <span aria-hidden className="flex gap-0.5 overflow-x-auto">
                        {Array.from({ length: slots }, (_, index) => {
                            const stage = month.pieces[index]?.stage;
                            const state = stage === 'published' ? 'live' : stage === 'delivered' ? 'delivered' : 'pending';
                            return <span key={index} className={cn('h-2.5 min-w-[3px] flex-1 rounded-[3px]', ticks[state].className)} />;
                        })}
                        {slots === 0 && <span className="h-2.5" />}
                    </span>
                </button>;
            })}
        </div>
        <ul aria-label="Month strip legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {Object.values(ticks).map(tick => <li key={tick.label} className="flex items-center gap-1.5">
                <span aria-hidden className={cn('inline-block h-2.5 w-4 rounded-[3px]', tick.className)} />{tick.label}
            </li>)}
        </ul>
    </div>;
}

function TimelineDrawer({ month, close, restoreFocus }: {
    month: TimelineMonth | null; close: () => void; restoreFocus: () => void;
}) {
    return <Dialog open={!!month} onOpenChange={open => { if (!open) close(); }}>
        <DialogContent showCloseButton={false}
            className="!inset-y-0 !right-0 !left-auto !h-dvh w-full !max-w-[560px] !translate-0 !grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden !rounded-none bg-card p-0 data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right motion-reduce:animate-none"
            onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
            {month && <>
                <div className="relative border-b border-border p-5 pr-16 sm:p-6 sm:pr-20">
                    <DialogTitle>Month {month.number}</DialogTitle>
                    <DialogDescription className="mt-2">{monthRange(month)} · {statusLine(month)}</DialogDescription>
                    <DialogClose asChild>
                        <Button variant="ghost" size="icon" className="absolute top-3 right-3 size-11" aria-label="Close month">
                            <X className="size-4" />
                        </Button>
                    </DialogClose>
                </div>
                <div className="space-y-3 overflow-y-auto p-5 sm:p-6">
                    <h3 className="text-sm font-semibold">Pieces this month</h3>
                    {month.pieces.length ? <ul className="space-y-2">
                        {month.pieces.map(piece => <li key={piece.id} className="rounded-lg border border-border p-3.5">
                            <p className="flex items-start gap-2 text-sm font-medium">
                                <FileText aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                                <span className="min-w-0 break-words">{piece.title}</span>
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">{contentLabels[piece.contentType]} · {stageLabels[piece.stage]}</p>
                            {piece.origin === 'import' && <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                                <p>{piece.sourceLabel ?? IMPORT_LABEL}</p>
                                {piece.importedDate && <p>Date from the old sheet (unverified): {piece.importedDate}</p>}
                            </div>}
                        </li>)}
                    </ul> : <p className="text-sm text-muted-foreground">No pieces recorded for this month.</p>}
                    {month.owed !== null && month.owed > month.pieces.length && <p className="text-sm text-muted-foreground">
                        {month.owed - month.pieces.length} not started yet
                    </p>}
                </div>
            </>}
        </DialogContent>
    </Dialog>;
}

export function DeliverablesTimeline({ timeline, clientId }: { timeline: Timeline; clientId: string }) {
    const [showAll, setShowAll] = useState(false);
    const [selectedMonth, setSelectedMonth] = useState<TimelineMonth | null>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const months = timeline.months;
    const current = months.at(-1);
    const earlierCount = Math.max(0, months.length - visibleMonths);
    const shown = showAll ? months : months.slice(earlierCount);
    const totals = months.reduce((sum, month) => {
        const { live, delivered, slots } = counts(month);
        return { marked: sum.marked + live + delivered, notLive: sum.notLive + delivered, slots: sum.slots + slots };
    }, { marked: 0, notLive: 0, slots: 0 });
    const days = current ? daysBetweenDates(timeline.today, current.end) : 0;
    const hasImportedHistory = months.some(month => month.pieces.some(piece => piece.origin === 'import'));
    const hasKnownOwed = months.some(month => month.owed !== null);
    const earlier = earlierCount === 1 ? 'Earlier · M1' : `Earlier · M1–M${earlierCount}`;

    function openMonth(month: TimelineMonth, event: MouseEvent<HTMLButtonElement>) {
        trigger.current = event.currentTarget;
        setSelectedMonth(month);
    }

    if (!current) {
        return <section aria-label="Deliverables timeline" className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
            <h2 className="text-xl font-semibold">No contract months yet</h2>
            {timeline.launch ? <p className="mt-2 text-sm text-muted-foreground">Month 1 starts {dateLabel(timeline.launch, true)}.</p>
                : <Button asChild className="mt-4 min-h-11">
                    <Link href={`/workspace/${encodeURIComponent(clientId)}?tab=overview&setup=details`}>Set launch date</Link>
                </Button>}
        </section>;
    }

    return <section aria-label="Deliverables timeline" className="mx-auto max-w-[1120px] space-y-8 pb-5">
        <header className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
            <div className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
                <span>Where things stand · M{current.number} of the contract, {days} {days === 1 ? 'day' : 'days'} left</span>
                <Popover>
                    <PopoverTrigger asChild>
                        <button type="button" aria-label="About this timeline"
                            className={cn('inline-grid size-11 shrink-0 place-items-center rounded-md hover:bg-secondary', focusClass)}>
                            <Info aria-hidden className="size-4" />
                        </button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="staff-canvas w-[min(22rem,calc(100vw-2rem))] bg-card text-sm">
                        {hasImportedHistory && <p className="font-semibold">{IMPORT_LABEL}</p>}
                        <p className="mt-2 text-muted-foreground">Pace starts with in-app dates. Imported history has no reliable delivered dates.</p>
                    </PopoverContent>
                </Popover>
            </div>
            <h2 className="text-2xl leading-tight font-semibold tracking-tight tabular-nums sm:text-[28px]">
                {totals.marked}{hasKnownOwed ? ` of ${totals.slots}` : ''} marked delivered.
                {totals.notLive > 0 && <span className="text-[#a44a08]"> {totals.notLive} {totals.notLive === 1 ? "isn't" : "aren't"} live yet.</span>}
            </h2>
            <MonthStrip months={months} openMonth={openMonth} />
        </header>

        <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2 className="text-[15px] font-semibold">Contract months</h2>
                    <p className="text-xs text-muted-foreground">Counted from launch</p>
                </div>
                {earlierCount > 0 && <button type="button" aria-expanded={showAll}
                    onClick={() => setShowAll(value => !value)}
                    className={cn('min-h-11 rounded px-1 text-xs font-medium underline underline-offset-2', focusClass)}>
                    {showAll ? `Show last ${visibleMonths}` : `Show all ${months.length}`}
                </button>}
            </div>
            {current.owed === null && <p className="mb-3 text-sm font-medium text-muted-foreground">Set content owed per month</p>}
            <ol className={cn('grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3', months.length >= 6 ? 'xl:grid-cols-7' : 'xl:grid-cols-4')}>
                {!showAll && earlierCount > 0 && <li>
                    <button type="button" aria-expanded={false} onClick={() => setShowAll(true)}
                        className={cn('flex h-full min-h-36 w-full flex-col gap-1.5 rounded-xl border border-dashed border-muted-foreground/65 p-3 text-left hover:bg-secondary', focusClass)}>
                        <span className="text-sm font-semibold">{earlier}</span>
                        <span className="text-xs text-muted-foreground">{earlierCount} {earlierCount === 1 ? 'month' : 'months'} · {months.slice(0, earlierCount).reduce((sum, month) => sum + month.pieces.length, 0)} recorded</span>
                        <span className="mt-auto flex items-center gap-1 pt-2 text-xs font-medium"><ChevronDown aria-hidden className="size-4" /> Show earlier</span>
                    </button>
                </li>}
                {shown.map(month => {
                    const isCurrent = month.number === current.number;
                    const imported = month.pieces.some(piece => piece.origin === 'import');
                    const status = statusLine(month);
                    return <li key={month.start} className="min-w-0">
                        <button type="button" onClick={event => openMonth(month, event)}
                            aria-label={`${monthLabel(month, isCurrent)}. ${status}. ${month.pieces.map(piece => piece.title).join(', ')}`}
                            className={cn('flex h-full min-h-36 w-full flex-col items-start gap-2 rounded-xl border border-border bg-card p-3 text-left shadow-sm hover:border-muted-foreground/60 hover:shadow-md', isCurrent && 'border-foreground ring-1 ring-foreground', focusClass)}>
                            <span className="flex w-full flex-wrap items-baseline justify-between gap-x-1.5">
                                <span className="text-sm font-semibold whitespace-nowrap">M{month.number}{isCurrent && <CurrentBadge />}</span>
                                <span className="text-[11px] text-muted-foreground tabular-nums">{monthRange(month)}</span>
                            </span>
                            <span className="text-xs font-semibold text-muted-foreground">{status}</span>
                            {month.pieces.slice(0, 3).map(piece => <span key={piece.id} className="flex max-w-full items-start gap-1.5 text-xs font-medium leading-5">
                                <FileText aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                                <span className="line-clamp-2 [overflow-wrap:anywhere]">{piece.title}</span>
                            </span>)}
                            {month.pieces.length > 3 && <span className="text-xs text-muted-foreground">+{month.pieces.length - 3} more</span>}
                            {month.owed !== null && month.owed > month.pieces.length &&
                                <span className="text-xs text-muted-foreground">{month.owed - month.pieces.length} not started yet</span>}
                            {imported && status !== 'Imported history' && <span className="text-xs text-muted-foreground">Imported history</span>}
                            {month.owed === null && timeline.firstTermFrom && <span className="mt-auto text-[11px] text-muted-foreground">
                                Owed unknown before {dateLabel(timeline.firstTermFrom, true)}
                            </span>}
                        </button>
                    </li>;
                })}
            </ol>
        </div>
        <TimelineDrawer month={selectedMonth} close={() => setSelectedMonth(null)} restoreFocus={() => trigger.current?.focus()} />
    </section>;
}
