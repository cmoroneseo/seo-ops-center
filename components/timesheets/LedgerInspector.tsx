'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { X, CheckCircle2, AlertTriangle, ExternalLink, Pencil, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatHourAmount } from '@/lib/hour-format';
import { formatDayHeading, formatDuration, formatSourceLabel } from '@/lib/timesheets/format';
import { ledgerLogMinutes, type LedgerLog, type LedgerClientGroup, type LedgerTaskRow } from '@/lib/timesheets/ledger';
import { midnightSplitLabel } from '@/lib/timer/attempt-state';

interface LedgerInspectorProps {
    group: LedgerClientGroup;
    row: LedgerTaskRow;
    /** Every entry in the week; the inspector filters to this row's ids. */
    entries: LedgerLog[];
    onClose: () => void;
    onAddTime: () => void;
    onMap?: (timeLogId: string) => void;
    canEditEntry?: (entry: LedgerLog) => boolean;
    onEditEntry?: (entryId: string) => void;
    onPausedTrimSaved?: () => void;
    onNeedsReviewResolved?: () => Promise<void> | void;
}

function PausedTimeEdit({ entry, onSaved }: { entry: LedgerLog; onSaved: () => void }) {
    const [open, setOpen] = useState(false);
    const [hours, setHours] = useState('');
    const [description, setDescription] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const correctedHours = Number(hours);
        if (!Number.isFinite(correctedHours) || correctedHours <= 0) {
            setError('Hours must be greater than 0.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const response = await fetch(`/api/timesheets/ledger/${encodeURIComponent(entry.id)}/trim`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hours: correctedHours, description }),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Unable to save time.');
            setOpen(false);
            onSaved();
        } catch (saveError) {
            setError(saveError instanceof Error ? saveError.message : 'Unable to save time.');
        } finally {
            setSaving(false);
        }
    }

    const inputClass = 'mt-1 w-full rounded-md border border-border bg-card px-2 py-1.5 text-sm text-foreground';
    const actionClass = 'rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
    if (!open) {
        return (
            <button type="button" className={cn('mt-3', actionClass)} onClick={() => {
                const seconds = entry.pausedRunningSeconds ?? entry.elapsedSeconds;
                setHours(String(seconds === undefined ? entry.hours : Math.floor(seconds / 3600 * 1e9) / 1e9));
                setDescription(entry.description);
                setError('');
                setOpen(true);
            }}>
                Edit time
            </button>
        );
    }

    return (
        <form className="mt-3 space-y-2 border-t border-border pt-3" onSubmit={save} noValidate>
            <label className="block text-sm font-medium">
                Hours
                <input type="number" inputMode="decimal" step="any" value={hours} disabled={saving}
                    onChange={event => setHours(event.target.value)} className={inputClass} />
            </label>
            <label className="block text-sm font-medium">
                Description
                <textarea value={description} disabled={saving} maxLength={2000} rows={3}
                    onChange={event => setDescription(event.target.value)} className={inputClass} />
            </label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-4">
                <button type="submit" disabled={saving} className={actionClass}>{saving ? 'Saving…' : 'Save'}</button>
                <button type="button" disabled={saving} onClick={() => setOpen(false)} className="text-sm text-muted-foreground">Cancel</button>
            </div>
        </form>
    );
}

function NeedsReviewActions({ entry, onResolved }: { entry: LedgerLog; onResolved: NonNullable<LedgerInspectorProps['onNeedsReviewResolved']> }) {
    const [confirmingVoid, setConfirmingVoid] = useState(false);
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState<'accept' | 'void' | null>(null);
    const promptId = useId();
    const noteRef = useRef<HTMLTextAreaElement>(null);
    const voidButtonRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (confirmingVoid) noteRef.current?.focus();
    }, [confirmingVoid]);

    async function resolve(action: 'accept' | 'void') {
        setSaving(action);
        setError('');
        try {
            const response = await fetch(`/api/timesheets/ledger/${encodeURIComponent(entry.id)}/review`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(action === 'void' ? { action, note } : { action }),
            });
            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.error || 'Unable to review time. Try again.');
            }
            await onResolved();
            setConfirmingVoid(false);
        } catch (reviewError) {
            setError(reviewError instanceof Error ? reviewError.message : 'Unable to review time. Try again.');
        } finally {
            setSaving(null);
        }
    }

    const actionClass = 'rounded text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';
    return (
        <div className="mt-3 space-y-2">
            <div className="flex flex-wrap gap-4">
                <button type="button" disabled={saving !== null || confirmingVoid} className={cn(actionClass, 'text-primary')}
                    onClick={() => void resolve('accept')}>
                    {saving === 'accept' ? 'Accepting…' : 'Accept time'}
                </button>
                <button type="button" ref={voidButtonRef} disabled={saving !== null} aria-expanded={confirmingVoid}
                    className={cn(actionClass, 'text-destructive')} onClick={() => {
                        setError('');
                        setConfirmingVoid(!confirmingVoid);
                    }}>
                    Void entry
                </button>
            </div>
            {confirmingVoid && (
                <form aria-labelledby={promptId} className="space-y-2 border-t border-border pt-3" onSubmit={event => {
                    event.preventDefault();
                    void resolve('void');
                }}>
                    <p id={promptId} className="text-sm text-foreground">
                        Void this entry? It stays in the history but stops counting. This can&apos;t be undone here.
                    </p>
                    <label className="block text-sm font-medium">
                        Note (optional)
                        <textarea ref={noteRef} aria-describedby={promptId} value={note} maxLength={500} rows={2} disabled={saving !== null}
                            onChange={event => setNote(event.target.value)}
                            className="mt-1 w-full rounded-md border border-border bg-card px-2 py-1.5 text-sm text-foreground" />
                    </label>
                    <div className="flex gap-4">
                        <button type="submit" disabled={saving !== null} className={cn(actionClass, 'text-destructive')}>
                            {saving === 'void' ? 'Voiding…' : 'Confirm void'}
                        </button>
                        <button type="button" disabled={saving !== null} className={cn(actionClass, 'text-muted-foreground')}
                            onClick={() => {
                                setConfirmingVoid(false);
                                setError('');
                                voidButtonRef.current?.focus();
                            }}>
                            Cancel
                        </button>
                    </div>
                </form>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
    );
}

export function LedgerInspector({
    group,
    row,
    entries,
    onClose,
    onAddTime,
    onMap,
    canEditEntry,
    onEditEntry,
    onPausedTrimSaved,
    onNeedsReviewResolved,
}: LedgerInspectorProps) {
    const headingRef = useRef<HTMLHeadingElement>(null);

    // Selecting a row moves focus into the panel so the grid stays keyboard
    // navigable; Escape returns control to the grid.
    useEffect(() => {
        headingRef.current?.focus();
    }, [row.key]);

    const rowEntries = entries
        .filter(entry => row.entryIds.includes(entry.id))
        .sort((left, right) => left.date.localeCompare(right.date));

    const budgetLabel = group.paused
        ? 'Not budget time until stop'
        : group.isInternal
        ? 'Internal'
        : rowEntries.every(entry => entry.countsTowardBudget)
            ? 'SEO budget'
            : rowEntries.some(entry => entry.countsTowardBudget)
                ? 'Mixed budget'
                : 'Non-budget';

    return (
        <aside
            aria-label={`Entries for ${row.taskTitle}`}
            onKeyDown={event => {
                if (event.key === 'Escape') onClose();
            }}
            className="flex h-full w-full flex-col rounded-xl border border-border bg-card"
        >
            <header className="flex items-start justify-between gap-3 border-b border-border p-5">
                <div className="min-w-0">
                    <h2
                        ref={headingRef}
                        tabIndex={-1}
                        className="text-lg font-semibold leading-snug text-foreground outline-none"
                    >
                        {row.taskTitle}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {group.clientName}
                        <span aria-hidden className="mx-2">•</span>
                        {budgetLabel}
                    </p>
                    <p className="mt-2 text-sm text-foreground">
                        Total this week: {formatDuration(row.totalMinutes, { zero: '0m' })}
                    </p>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close entry details"
                    className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                    <X className="h-5 w-5" aria-hidden />
                </button>
            </header>

            <div className="flex-1 overflow-y-auto p-5">
                <h3 className="text-sm font-medium text-foreground">
                    Time entries ({rowEntries.length})
                </h3>

                <ul className="mt-3 space-y-3">
                    {rowEntries.map(entry => {
                        const heading = formatDayHeading(entry.date);
                        const needsReview = entry.importStatus === 'needs_context';
                        const cappedBotTimer = entry.status === 'needs_review';
                        const pausedBotTimer = entry.status === 'paused';
                        const splitNote = midnightSplitLabel(entry, entries);
                        return (
                            <li
                                key={entry.id}
                                className="rounded-lg border border-border bg-background p-4"
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                                        <span
                                            aria-hidden
                                            className={cn(
                                                'h-1.5 w-1.5 rounded-full',
                                                entry.source === 'basecamp' ? 'bg-sky-400' : 'bg-primary',
                                            )}
                                        />
                                        {heading.weekday}, {heading.date}
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-medium tabular-nums text-foreground">
                                            {formatDuration(ledgerLogMinutes(entry), { zero: '0m' })}
                                        </span>
                                        {entry.status === 'logged' && onEditEntry && canEditEntry?.(entry) && (
                                            <button type="button" aria-label="Edit time entry" onClick={() => onEditEntry(entry.id)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                                                <Pencil className="h-3.5 w-3.5" aria-hidden />
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {splitNote && (
                                    <p data-split-note className="mt-2 text-sm text-foreground">
                                        {splitNote}
                                    </p>
                                )}

                                <div className="mt-1 flex items-center justify-between gap-3">
                                    <p className={cn(
                                        'min-w-0 text-sm text-muted-foreground',
                                        pausedBotTimer && 'whitespace-pre-line',
                                    )}>
                                        {entry.description || 'No description'}
                                    </p>
                                    <span className="shrink-0 text-xs text-muted-foreground">
                                        {formatSourceLabel([entry.source])}
                                    </span>
                                </div>

                                {cappedBotTimer && (
                                    <p className="mt-2 flex items-start gap-2 text-sm text-amber-500">
                                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                                        <span>Stopped at the timer cap. Accept it to count it, or void it.</span>
                                    </p>
                                )}

                                {pausedBotTimer && (
                                    <p className="mt-2 text-sm text-foreground">
                                        Paused. The time so far stays on this entry. Nothing was sent to Basecamp.
                                    </p>
                                )}

                                {entry.trimmedFromSeconds !== undefined && (
                                    <p className="mt-2 text-sm text-muted-foreground">
                                        Trimmed from {formatHourAmount(entry.trimmedFromSeconds / 3600)} h
                                    </p>
                                )}

                                <div className="mt-3 flex items-center justify-between gap-3">
                                    {pausedBotTimer ? (
                                        <span className="text-sm font-medium text-foreground">Paused</span>
                                    ) : cappedBotTimer ? (
                                        <span className="flex items-center gap-2 text-sm text-amber-500">
                                            <AlertTriangle className="h-4 w-4" aria-hidden />
                                            Needs review
                                        </span>
                                    ) : needsReview ? (
                                        <span className="flex items-center gap-2 text-sm text-amber-500">
                                            <AlertTriangle className="h-4 w-4" aria-hidden />
                                            Needs mapping
                                        </span>
                                    ) : (
                                        <span className="flex items-center gap-2 text-sm text-muted-foreground">
                                            <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden />
                                            {entry.taskId ? 'Mapped to task' : 'Mapped to client'}
                                        </span>
                                    )}

                                    {needsReview && onMap && (
                                        <button
                                            type="button"
                                            onClick={() => onMap(entry.id)}
                                            className="rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                                        >
                                            Map entry
                                        </button>
                                    )}
                                </div>
                                {pausedBotTimer && entry.isBotTimer && onPausedTrimSaved && (
                                    <PausedTimeEdit entry={entry} onSaved={onPausedTrimSaved} />
                                )}
                                {cappedBotTimer && entry.isBotTimer && onNeedsReviewResolved && (
                                    <>
                                        <NeedsReviewActions entry={entry} onResolved={onNeedsReviewResolved} />
                                        {/* The workspace overview at /workspace/[id] renders the client's ActivityFeed. */}
                                        {entry.clientId && (
                                            <Link href={`/workspace/${entry.clientId}`} className="mt-2 inline-block rounded text-sm text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                                                Edit hours or send to Basecamp
                                            </Link>
                                        )}
                                    </>
                                )}
                            </li>
                        );
                    })}
                </ul>

                <button
                    type="button"
                    onClick={onAddTime}
                    className="mt-4 flex items-center gap-2 rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                    <Plus className="h-4 w-4" aria-hidden />
                    Add time to this task
                </button>

                {row.sources.length > 0 && (
                    <section className="mt-6">
                        <h3 className="text-sm font-medium text-foreground">Row details</h3>
                        <dl className="mt-3 rounded-lg border border-border bg-background p-4 text-sm">
                            <div className="flex items-center justify-between py-1">
                                <dt className="text-muted-foreground">Source of truth</dt>
                                <dd className="text-foreground">{formatSourceLabel(row.sources)}</dd>
                            </div>
                            <div className="flex items-center justify-between py-1">
                                <dt className="text-muted-foreground">Entries</dt>
                                <dd className="text-foreground">{row.entryIds.length}</dd>
                            </div>
                        </dl>
                    </section>
                )}
            </div>

            {row.taskId && (
                <footer className="border-t border-border p-5">
                    <Link
                        href={`/tasks?task=${encodeURIComponent(row.taskId)}`}
                        className="flex items-center justify-center gap-2 rounded-lg border border-primary px-4 py-2.5 text-sm font-medium text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                        Open task
                        <ExternalLink className="h-4 w-4" aria-hidden />
                    </Link>
                </footer>
            )}
        </aside>
    );
}
