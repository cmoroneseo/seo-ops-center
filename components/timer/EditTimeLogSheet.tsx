'use client';

import { PrivateTimeLogNote } from './PrivateTimeLogNote';
import { ModalFocusScope } from '@/components/ui/modal-focus-scope';
import { useState, useRef, useEffect, KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { X, Clock, CheckCircle2, StickyNote, ChevronDown, ChevronUp, Pencil, Check, Plus, Trash2, AlertTriangle, Send } from 'lucide-react';
import { TimeLog, SessionNote } from '@/lib/types';
import { updateTimeLog, setTimeLogWorkedWindow, getClientTimesheetSyncEnabled, pushTimeLogToBasecamp } from '@/lib/supabase/time-logs';
import type { ClientBasecampSyncResult } from '@/lib/basecamp/client-sync';
import { BASECAMP_CONFLICT_MESSAGE, BASECAMP_EDIT_CONFLICT_MESSAGE, isBasecampConflict } from '@/lib/basecamp/timesheet-conflict';
import { buildTimeLogEditPatch, localTimeZone, roundLoggedHours, saveTimeLogEdit, workedWindowForEdit } from '@/lib/timer/manual-segment';
import { cn } from '@/lib/utils';
import { isExternalHref, safeHref } from '@/lib/links/safe-href';

// ── Helpers ───────────────────────────────────────────────────────────────────

function renderNoteText(text: string) {
    const parts = text.split(/(\[[^\]]+\]\([^)]+\))/g);
    return parts.map((part, i) => {
        const match = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (match) {
            // Never trust the captured URL. A note reading
            // `[click](javascript:alert(document.cookie))` used to render as a
            // working script link; a rejected URL now degrades to plain label
            // text so what the person typed is still readable.
            const href = safeHref(match[2]);
            if (!href) return <span key={i}>{match[1]}</span>;
            const external = isExternalHref(href);
            return (
                <a
                    key={i}
                    href={href}
                    target={external ? '_blank' : undefined}
                    rel={external ? 'noopener noreferrer' : undefined}
                    className="text-primary underline underline-offset-2 hover:opacity-80"
                >
                    {match[1]}
                </a>
            );
        }
        return <span key={i}>{part}</span>;
    });
}

// ── Editable note row ─────────────────────────────────────────────────────────

function EditableNoteRow({
    note,
    onEdit,
    onDelete,
}: {
    note: SessionNote;
    onEdit: (text: string) => void;
    onDelete: () => void;
}) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(note.text);
    const ref = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        const input = ref.current;
        if (editing && input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        }
    }, [editing]);

    const confirm = () => {
        const t = draft.trim();
        if (t && t !== note.text) onEdit(t);
        else setDraft(note.text);
        setEditing(false);
    };

    const cancel = () => { setDraft(note.text); setEditing(false); };

    const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); confirm(); }
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    };

    return (
        <div className="group flex items-start gap-2 py-2 border-b border-border/40 last:border-0">
            <div className="flex-1 min-w-0">
                {editing ? (
                    <textarea
                        ref={ref}
                        value={draft}
                        onChange={e => setDraft(e.target.value)}
                        onKeyDown={handleKey}
                        onBlur={confirm}
                        rows={2}
                        className="w-full bg-background border border-primary/50 rounded-lg px-2 py-1.5 text-xs text-foreground outline-none resize-none focus:ring-1 focus:ring-primary/30 leading-relaxed"
                    />
                ) : (
                    <p
                        className="text-xs text-foreground/80 leading-relaxed break-words cursor-text"
                        onDoubleClick={() => setEditing(true)}
                    >
                        {renderNoteText(note.text)}
                    </p>
                )}
                <span className="text-[10px] text-muted-foreground mt-0.5 block">
                    {new Date(note.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {!editing && (
                        <span className="ml-1.5 opacity-0 group-hover:opacity-60 transition-opacity">· double-click to edit</span>
                    )}
                </span>
            </div>

            <div className="flex flex-col gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity mt-0.5">
                {editing ? (
                    <button type="button" onClick={confirm} className="text-green-500 hover:text-green-400 transition-colors">
                        <Check className="h-3 w-3" />
                    </button>
                ) : (
                    <button type="button" onClick={() => setEditing(true)} className="text-muted-foreground hover:text-foreground transition-colors">
                        <Pencil className="h-3 w-3" />
                    </button>
                )}
                <button type="button" onClick={onDelete} className="text-muted-foreground hover:text-destructive transition-colors">
                    <Trash2 className="h-3 w-3" />
                </button>
            </div>
        </div>
    );
}

// ── Main component ────────────────────────────────────────────────────────────

const CATEGORIES = ['Content', 'Technical', 'Strategy', 'Reporting', 'Calls'];
const BASECAMP_SYNC_TIMEOUT_MS = 15_000;

async function waitForBasecamp(basecamp: Promise<ClientBasecampSyncResult>): Promise<ClientBasecampSyncResult> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            basecamp,
            new Promise<ClientBasecampSyncResult>(resolve => {
                timeout = setTimeout(() => resolve({
                    success: false,
                    error: 'Basecamp sync is still pending. Check the entry again shortly.',
                }), BASECAMP_SYNC_TIMEOUT_MS);
            }),
        ]);
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Basecamp sync failed.' };
    } finally {
        clearTimeout(timeout);
    }
}

interface EditTimeLogSheetProps {
    log: TimeLog;
    onClose: () => void;
    onSaved: (updated: TimeLog) => void;
}

export function EditTimeLogSheet({ log, onClose, onSaved }: EditTimeLogSheetProps) {
    const [description, setDescription] = useState(log.description);
    const [hours, setHours] = useState(String(log.hours));
    const [minutes, setMinutes] = useState(String(Math.round(log.hours * 60)));
    const [startTime, setStartTime] = useState('');
    const [finishTime, setFinishTime] = useState('');
    const [billable, setBillable] = useState(log.billable);
    const [category, setCategory] = useState(log.category ?? '');
    const [date, setDate] = useState(log.date.slice(0, 10));
    const [notes, setNotes] = useState<SessionNote[]>(log.sessionNotes ?? []);
    const [showNotes, setShowNotes] = useState((log.sessionNotes?.length ?? 0) > 0);
    const [newNoteText, setNewNoteText] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const [isSyncing, setIsSyncing] = useState(false);
    const [formError, setFormError] = useState('');
    const [pendingSaved, setPendingSaved] = useState<TimeLog | null>(null);
    const canPlaceWindow = (log.segments?.length ?? 0) === 0;
    // Basecamp sync state: 'synced' | 'error' | 'available' (can send) | 'off'
    const [bcState, setBcState] = useState<'synced' | 'error' | 'available' | 'off'>(
        log.basecampSyncError ? 'error' : log.basecampEntryId ? 'synced' : 'off'
    );
    const [bcSending, setBcSending] = useState(false);
    const [bcError, setBcError] = useState(log.basecampSyncError ?? '');

    // Unsynced entry with no error: offer "Send to Basecamp" if the client allows it
    useEffect(() => {
        if (log.basecampEntryId || log.basecampSyncError) return;
        getClientTimesheetSyncEnabled(log.clientId).then(enabled => {
            if (enabled) setBcState('available');
        });
    }, [log.basecampEntryId, log.basecampSyncError, log.clientId]);

    const sendToBasecamp = async () => {
        setBcSending(true);
        try {
            const data = await pushTimeLogToBasecamp(log.id, !log.basecampEntryId);
            if (data.success) {
                if (log.status === 'needs_review') {
                    await updateTimeLog(log.id, { status: 'logged' });
                }
                setBcState('synced');
                setBcError('');
            } else {
                setBcState('error');
                setBcError(data.error || 'Basecamp sync failed');
            }
        } catch {
            setBcState('error');
            setBcError('Basecamp sync failed — check your connection and try again.');
        } finally {
            setBcSending(false);
        }
    };

    const placement = canPlaceWindow
        ? workedWindowForEdit({
            segmentCount: 0,
            date,
            startTime,
            finishTime,
            timeZone: localTimeZone(),
        })
        : { window: null, error: null };
    const hoursLocked = Boolean(placement.window);
    const hoursValue = placement.window ? String(placement.window.hours) : hours;
    const minutesValue = placement.window ? String(Math.round(placement.window.hours * 60)) : minutes;

    useEffect(() => {
        if (!pendingSaved || formError) return;
        const timeout = setTimeout(() => onSaved(pendingSaved), 900);
        return () => clearTimeout(timeout);
    }, [pendingSaved, formError, onSaved]);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSaving || bcSending || placement.error) return;
        const patch = buildTimeLogEditPatch(log, {
            description,
            hours: hoursValue === '' ? log.hours : Number(hoursValue),
            billable,
            category,
            date,
            sessionNotes: notes,
        });
        if (!Object.keys(patch).length && !placement.window) {
            onClose();
            return;
        }
        setIsSaving(true);
        setFormError('');

        const result = await saveTimeLogEdit({ updateLog: updateTimeLog, attachWindow: setTimeLogWorkedWindow }, {
            id: log.id,
            patch,
            workedWindow: placement.window,
        });

        if (!result.success) {
            setFormError(result.error || 'Could not save this entry.');
        } else {
            const saved: TimeLog = {
                ...log,
                ...patch,
                category: patch.category === null ? undefined : patch.category ?? log.category,
            };
            if (placement.window && !result.segmentWarning) {
                saved.segments = [{
                    id: `placed:${log.id}`,
                    timeLogId: log.id,
                    organizationId: log.organizationId,
                    userId: log.userId,
                    startedAt: placement.window.startedAt,
                    endedAt: placement.window.endedAt,
                }];
            }
            let syncWarning = '';
            if (log.basecampEntryId && result.basecamp) {
                setIsSyncing(true);
                const sync = await waitForBasecamp(result.basecamp);
                setIsSyncing(false);
                saved.basecampSyncError = sync.success ? undefined : sync.error || 'Basecamp sync failed.';
                if (saved.basecampSyncError) {
                    syncWarning = isBasecampConflict(saved.basecampSyncError)
                        ? BASECAMP_EDIT_CONFLICT_MESSAGE
                        : `Saved in SEO Ops. Basecamp sync did not complete. ${saved.basecampSyncError}`;
                }
            }
            setFormError([result.segmentWarning, syncWarning].filter(Boolean).join('\n'));
            setPendingSaved(saved);
        }
        setIsSaving(false);
    };

    const addNote = () => {
        const text = newNoteText.trim();
        if (!text) return;
        setNotes(prev => [...prev, { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() }]);
        setNewNoteText('');
    };

    const editNote = (id: string, text: string) => {
        setNotes(prev => prev.map(n => n.id === id ? { ...n, text } : n));
    };

    const deleteNote = (id: string) => {
        setNotes(prev => prev.filter(n => n.id !== id));
    };

    const close = () => {
        if (!isSaving && !bcSending && !pendingSaved) onClose();
    };

    return createPortal(
        <div
            className="fixed inset-0 z-[150] flex items-end justify-center bg-black/40 backdrop-blur-sm"
            onClick={close}
        >
            <ModalFocusScope label="Edit time entry" onEscape={close}>
            <div
                className="w-full max-w-lg mb-0 bg-card border border-border border-b-0 rounded-t-2xl shadow-2xl animate-in slide-in-from-bottom-4 duration-200"
                onClick={e => e.stopPropagation()}
            >
                {/* Handle bar */}
                <div className="flex justify-center pt-3 pb-1">
                    <div className="w-10 h-1 rounded-full bg-border" />
                </div>

                {/* Header */}
                <div className="flex items-center justify-between px-5 py-3 border-b border-border/50">
                    <div className="flex items-center gap-2">
                        <Clock className="h-4 w-4 text-primary" />
                        <span className="font-semibold text-sm">Edit Time Entry</span>
                        <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                            {new Date(log.date.includes('T') ? log.date : log.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </span>
                    </div>
                    {!pendingSaved && (
                        <button type="button" onClick={close} disabled={isSaving || bcSending} aria-label="Close time entry editor" className="text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50">
                            <X className="h-4 w-4" />
                        </button>
                    )}
                </div>

                {pendingSaved ? (
                    <div className="px-5 py-10 flex flex-col items-center gap-3 animate-in fade-in">
                        <div className="w-12 h-12 rounded-full bg-green-500/10 flex items-center justify-center text-green-500">
                            <CheckCircle2 className="h-6 w-6" />
                        </div>
                        <p className="font-semibold">Entry updated!</p>
                        {formError && (
                            <>
                                <p role="alert" className="text-xs text-center text-destructive max-w-xs whitespace-pre-line">{formError}</p>
                                <button type="button" autoFocus onClick={() => onSaved(pendingSaved)} className="text-sm font-medium text-primary hover:underline">
                                    Done
                                </button>
                            </>
                        )}
                    </div>
                ) : (
                    <form onSubmit={handleSave} className="px-5 py-4 max-h-[80vh] overflow-y-auto">
                        <fieldset disabled={isSaving || bcSending} className="min-w-0 space-y-4">
                        {/* Client context */}
                        {log.clientName && (
                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                <span className="bg-primary/10 text-primary font-medium px-2 py-0.5 rounded-full text-xs">
                                    {log.clientName}
                                </span>
                                {log.category && (
                                    <span className="text-xs text-muted-foreground">{log.category}</span>
                                )}
                            </div>
                        )}

                        {log.status === 'needs_review' && (
                            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-500">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>This bot timer was stopped at its length cap. Saving accepts the hours. Send to Basecamp when the amount is right.</span>
                            </div>
                        )}

                        {/* Basecamp sync status */}
                        {bcState === 'synced' && (
                            <div className="flex items-center gap-1.5 text-xs text-green-600 dark:text-green-500">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Synced to Basecamp — saving here updates the timesheet too
                            </div>
                        )}
                        {bcState === 'error' && (
                            <div className="rounded-lg bg-yellow-500/10 border border-yellow-500/20 p-2.5 space-y-1.5">
                                <div className="flex items-start gap-1.5 text-xs text-yellow-700 dark:text-yellow-500">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                    <span>{isBasecampConflict(bcError) ? BASECAMP_CONFLICT_MESSAGE : `Couldn't send to Basecamp. ${bcError}`}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={sendToBasecamp}
                                    disabled={bcSending}
                                    className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                                >
                                    {bcSending ? 'Retrying…' : 'Try again'}
                                </button>
                            </div>
                        )}
                        {bcState === 'available' && (
                            <button
                                type="button"
                                onClick={sendToBasecamp}
                                disabled={bcSending}
                                className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                            >
                                <Send className="h-3 w-3" />
                                {bcSending ? 'Sending…' : 'Send to Basecamp timesheet'}
                            </button>
                        )}

                        {/* Description */}
                        <div className="space-y-1.5">
                            <label htmlFor="edit-log-description" className="text-xs font-medium text-muted-foreground">
                                Description{log.description.trim() !== '' ? ' *' : ''}
                            </label>
                            <textarea
                                id="edit-log-description"
                                required={log.description.trim() !== ''}
                                autoFocus
                                rows={2}
                                value={description}
                                onChange={e => setDescription(e.target.value)}
                                className="w-full p-2.5 rounded-lg bg-background border border-border text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all resize-none"
                            />
                            <PrivateTimeLogNote note={log.note} />
                        </div>

                        {canPlaceWindow && (
                            <div className="space-y-1.5">
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <label htmlFor="edit-log-start" className="text-xs font-medium text-muted-foreground">Start time</label>
                                        <input
                                            id="edit-log-start"
                                            type="time"
                                            step={60}
                                            value={startTime}
                                            onChange={e => { setStartTime(e.target.value); setFormError(''); }}
                                            className="w-full p-2 rounded-lg bg-background border border-border text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label htmlFor="edit-log-finish" className="text-xs font-medium text-muted-foreground">Finish time</label>
                                        <input
                                            id="edit-log-finish"
                                            type="time"
                                            step={60}
                                            value={finishTime}
                                            onChange={e => { setFinishTime(e.target.value); setFormError(''); }}
                                            className="w-full p-2 rounded-lg bg-background border border-border text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all"
                                        />
                                    </div>
                                </div>
                                <p className="text-[11px] text-muted-foreground">Optional. Both times place this entry on the planner and set the hours.</p>
                            </div>
                        )}

                        {(placement.error || formError) && (
                            <p className="text-xs text-destructive">{placement.error || formError}</p>
                        )}

                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            {/* Hours */}
                            <div className="space-y-1.5">
                                <label htmlFor="edit-log-hours" className="text-xs font-medium text-muted-foreground">Hours</label>
                                <input
                                    id="edit-log-hours"
                                    type="number"
                                    step="any"
                                    min="0"
                                    max="999.99"
                                    readOnly={hoursLocked}
                                    value={hoursValue}
                                    onChange={e => {
                                        const value = e.target.value;
                                        setHours(value);
                                        setMinutes(value === '' ? '' : String(Math.round(roundLoggedHours(Number(value)) * 60)));
                                    }}
                                    onBlur={() => { if (!hoursLocked && hours !== '') setHours(String(roundLoggedHours(Number(hours)))); }}
                                    className="w-full p-2 rounded-lg bg-background border border-border text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all read-only:bg-muted/40"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label htmlFor="edit-log-minutes" className="text-xs font-medium text-muted-foreground">Minutes</label>
                                <input
                                    id="edit-log-minutes"
                                    type="number"
                                    step={1}
                                    min="0"
                                    max="59999"
                                    readOnly={hoursLocked}
                                    value={minutesValue}
                                    onChange={e => {
                                        const value = e.target.value;
                                        setMinutes(value);
                                        setHours(value === '' ? '' : String(roundLoggedHours(Number(value) / 60)));
                                    }}
                                    className="w-full p-2 rounded-lg bg-background border border-border text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all read-only:bg-muted/40"
                                />
                            </div>

                            {/* Date */}
                            <div className="space-y-1.5">
                                <label htmlFor="edit-log-date" className="text-xs font-medium text-muted-foreground">Date</label>
                                <input
                                    id="edit-log-date"
                                    type="date"
                                    required
                                    value={date}
                                    onChange={e => setDate(e.target.value)}
                                    className="w-full p-2 rounded-lg bg-background border border-border text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all"
                                />
                            </div>

                            {/* Category */}
                            <div className="space-y-1.5">
                                <label htmlFor="edit-log-category" className="text-xs font-medium text-muted-foreground">Category</label>
                                <select
                                    id="edit-log-category"
                                    value={category}
                                    onChange={e => setCategory(e.target.value)}
                                    className="w-full p-2 rounded-lg bg-background border border-border text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all"
                                >
                                    <option value="">General</option>
                                    {log.category && !CATEGORIES.includes(log.category) && <option value={log.category}>{log.category}</option>}
                                    {CATEGORIES.map(value => <option key={value} value={value}>{value}</option>)}
                                </select>
                            </div>
                        </div>

                        {/* Billable toggle */}
                        <label className="flex items-center gap-2 cursor-pointer select-none text-sm">
                            <div
                                className={cn(
                                    'relative w-9 h-5 rounded-full transition-colors duration-200',
                                    billable ? 'bg-primary' : 'bg-muted-foreground/30'
                                )}
                                onClick={() => setBillable(b => !b)}
                            >
                                <span className={cn(
                                    'absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200',
                                    billable ? 'translate-x-4' : 'translate-x-0'
                                )} />
                            </div>
                            <span className="text-muted-foreground">Billable</span>
                        </label>

                        {/* Session Notes */}
                        <div className="rounded-xl border border-border/60 overflow-hidden">
                            <button
                                type="button"
                                onClick={() => setShowNotes(p => !p)}
                                className="w-full flex items-center justify-between px-3 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                            >
                                <span className="flex items-center gap-1.5">
                                    <StickyNote className="h-3 w-3" />
                                    Session Notes
                                    {notes.length > 0 && (
                                        <span className="px-1.5 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-bold leading-none">
                                            {notes.length}
                                        </span>
                                    )}
                                </span>
                                {showNotes ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            </button>

                            {showNotes && (
                                <div className="border-t border-border/40">
                                    {notes.length > 0 && (
                                        <div className="px-3 pt-1 pb-0 max-h-48 overflow-y-auto">
                                            {notes.map(n => (
                                                <EditableNoteRow
                                                    key={n.id}
                                                    note={n}
                                                    onEdit={text => editNote(n.id, text)}
                                                    onDelete={() => deleteNote(n.id)}
                                                />
                                            ))}
                                        </div>
                                    )}

                                    {/* Add new note inline */}
                                    <div className="px-3 py-2 border-t border-border/30 flex items-end gap-2">
                                        <textarea
                                            value={newNoteText}
                                            onChange={e => setNewNoteText(e.target.value)}
                                            onKeyDown={e => {
                                                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addNote(); }
                                            }}
                                            rows={1}
                                            placeholder="Add a note… ↵ to save"
                                            className="flex-1 bg-transparent text-xs p-1.5 outline-none resize-none placeholder:text-muted-foreground/50 leading-relaxed border border-border rounded-lg focus:border-primary/50 focus:ring-1 focus:ring-primary/20"
                                        />
                                        <button
                                            type="button"
                                            onClick={addNote}
                                            disabled={!newNoteText.trim()}
                                            className="mb-0.5 h-6 w-6 flex items-center justify-center rounded-lg bg-primary/10 text-primary hover:bg-primary/20 transition-colors disabled:opacity-30 disabled:cursor-not-allowed shrink-0"
                                        >
                                            <Plus className="h-3 w-3" />
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Actions */}
                        <div className="flex gap-3 pt-1 pb-2">
                            <button
                                type="button"
                                onClick={close}
                                className="flex-1 py-2 rounded-lg border border-border text-sm text-muted-foreground hover:bg-muted transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={Boolean(placement.error)}
                                className="flex-[2] py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                            >
                                {isSyncing ? 'Saving to Basecamp...' : isSaving ? 'Saving…' : 'Save Changes'}
                            </button>
                        </div>
                        </fieldset>
                        {isSyncing && <p role="status" className="sr-only">Saving to Basecamp...</p>}
                    </form>
                )}
            </div>
            </ModalFocusScope>
        </div>,
        document.body,
    );
}
