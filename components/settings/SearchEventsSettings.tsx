'use client';

import { CalendarRange, MoreHorizontal, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { StatusPill } from '@/components/search-events/StatusPill';
import { KIND_LABELS, MANUAL_EVENT_KINDS, type ManualEventKind, type SearchEvent } from '@/lib/search-events/model';
import { dateInputValue, eventDates } from '@/lib/search-events/present';
import { cn } from '@/lib/utils';

export interface SearchEventsDraft {
    title: string;
    kind: ManualEventKind;
    startDate: string;
    endDate: string;
}

const EMPTY: SearchEventsDraft = { title: '', kind: 'gsc_data_issue', startDate: '', endDate: '' };

export interface SearchEventsList {
    enabled: boolean;
    ready?: boolean;
    canEdit?: boolean;
    events?: SearchEvent[];
    message?: string;
    error?: string;
}

/** Loads the list. data.enabled is false while SEARCH_EVENTS_ENABLED is off, so callers hide the tab. */
export function useSearchEvents(organizationId: string | null) {
    const [data, setData] = useState<SearchEventsList | null>(null);
    const [error, setError] = useState<string | null>(null);
    const reload = useCallback(async () => {
        if (!organizationId) return;
        const response = await fetch(`/api/search-events?organizationId=${encodeURIComponent(organizationId)}`);
        const payload = await response.json() as SearchEventsList;
        if (!response.ok) throw new Error(payload.error ?? 'Search events could not be loaded.');
        setData(payload);
    }, [organizationId]);
    useEffect(() => {
        setData(null);
        reload().catch(loadError => setError(loadError instanceof Error ? loadError.message : 'Search events could not be loaded.'));
    }, [reload]);
    return { data, error, setError, reload };
}

export function SearchEventsSettings({ organizationId, list }: { organizationId: string; list: ReturnType<typeof useSearchEvents> }) {
    const [busy, setBusy] = useState(false);
    const { data, error, setError, reload } = list;

    async function send(method: 'POST' | 'PATCH' | 'DELETE', init: { id?: string; draft?: SearchEventsDraft }): Promise<boolean> {
        setBusy(true);
        setError(null);
        try {
            const url = method === 'DELETE'
                ? `/api/search-events?organizationId=${encodeURIComponent(organizationId)}&id=${encodeURIComponent(init.id ?? '')}`
                : '/api/search-events';
            const response = await fetch(url, {
                method,
                headers: { 'content-type': 'application/json' },
                body: method === 'DELETE' ? undefined : JSON.stringify({ organizationId, id: init.id, ...init.draft, endDate: init.draft?.endDate || null }),
            });
            const payload = await response.json() as { error?: string };
            if (!response.ok) throw new Error(payload.error ?? 'The event could not be saved.');
            await reload();
            return true;
        } catch (sendError) {
            setError(sendError instanceof Error ? sendError.message : 'The event could not be saved.');
            return false;
        } finally {
            setBusy(false);
        }
    }

    if (!data?.enabled) return null;
    return (
        <SearchEventsCard
            events={data.events ?? []}
            canEdit={data.ready === true && data.canEdit === true}
            notice={data.ready === false ? data.message ?? null : null}
            error={error}
            busy={busy}
            onAdd={draft => send('POST', { draft })}
            onSave={(id, draft) => send('PATCH', { id, draft })}
            onDelete={id => send('DELETE', { id })}
        />
    );
}

function initials(name: string | null): string {
    if (!name) return '?';
    return name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('');
}

const inputClass = 'w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring';
const quiet = 'rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50';

function EventForm({ initial, label, busy, submit, onSubmit, onCancel }: {
    initial: SearchEventsDraft;
    label: string;
    busy: boolean;
    submit: string;
    onSubmit: (draft: SearchEventsDraft) => Promise<boolean>;
    onCancel: () => void;
}) {
    const [draft, setDraft] = useState(initial);
    return (
        <form
            aria-label={label}
            className="grid gap-2 bg-muted/20 p-4 sm:grid-cols-[minmax(0,1fr)_12rem_auto_auto] sm:items-center"
            onSubmit={event => { event.preventDefault(); void onSubmit(draft); }}
        >
            <input aria-label="What happened" placeholder="What happened" value={draft.title} maxLength={200} onChange={event => setDraft({ ...draft, title: event.target.value })} className={inputClass} />
            <select aria-label="Type" value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as ManualEventKind })} className={inputClass}>
                {MANUAL_EVENT_KINDS.map(kind => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}
            </select>
            <div className="flex items-center gap-2">
                <input type="date" aria-label="Start day" value={draft.startDate} onChange={event => setDraft({ ...draft, startDate: event.target.value })} className={inputClass} />
                <span className="text-xs text-muted-foreground">to</span>
                <input type="date" aria-label="End day (leave empty if still going on)" value={draft.endDate} onChange={event => setDraft({ ...draft, endDate: event.target.value })} className={inputClass} />
            </div>
            <div className="flex justify-end gap-2">
                <button type="button" className={quiet} disabled={busy} onClick={onCancel}>Cancel</button>
                <button type="submit" className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50" disabled={busy || !draft.title.trim() || !draft.startDate}>{submit}</button>
            </div>
        </form>
    );
}

export function SearchEventsCard({
    events,
    canEdit,
    notice,
    error,
    busy,
    onAdd,
    onSave,
    onDelete,
}: {
    events: SearchEvent[];
    canEdit: boolean;
    notice: string | null;
    error: string | null;
    busy: boolean;
    onAdd: (draft: SearchEventsDraft) => Promise<boolean>;
    onSave: (id: string, draft: SearchEventsDraft) => Promise<boolean>;
    onDelete: (id: string) => Promise<boolean>;
}) {
    const [adding, setAdding] = useState(false);
    const [editing, setEditing] = useState<string | null>(null);
    const [menu, setMenu] = useState<string | null>(null);

    return (
        <section className="rounded-xl border border-border bg-card p-6" aria-labelledby="search-events-title">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 flex-1 basis-72 items-center gap-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500/10">
                        <CalendarRange className="h-5 w-5 text-amber-600" />
                    </div>
                    <div>
                        <h3 id="search-events-title" className="text-lg font-medium">Search events</h3>
                        <p className="text-sm text-muted-foreground">Google updates and data problems that can explain a change in any client’s numbers. They show on the Search charts.</p>
                    </div>
                </div>
                {canEdit && (
                    <button
                        type="button"
                        onClick={() => { setAdding(true); setEditing(null); }}
                        disabled={adding}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                    >
                        <Plus className="h-4 w-4" />Add event
                    </button>
                )}
            </div>
            {notice && <p className="mt-4 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">{notice}</p>}
            {error && <p role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}

            <div className="mt-5 divide-y divide-border/60 rounded-md border">
                {adding && (
                    <EventForm initial={EMPTY} label="Add event" submit="Add event" busy={busy} onCancel={() => setAdding(false)} onSubmit={draft => onAdd(draft).then(ok => { if (ok) setAdding(false); return ok; })} />
                )}
                {events.length === 0 && !adding && <p className="p-4 text-center text-sm text-muted-foreground">No search events yet.</p>}
                {events.map(event => {
                    const google = event.source === 'google_status';
                    if (editing === event.id) {
                        return (
                            <EventForm
                                key={event.id}
                                label={`Edit ${event.title}`}
                                submit="Save"
                                busy={busy}
                                initial={{
                                    title: event.title,
                                    kind: (MANUAL_EVENT_KINDS as readonly string[]).includes(event.kind) ? event.kind as ManualEventKind : 'other',
                                    startDate: dateInputValue(event.startedAt),
                                    endDate: dateInputValue(event.endedAt),
                                }}
                                onCancel={() => setEditing(null)}
                                onSubmit={draft => onSave(event.id, draft).then(ok => { if (ok) setEditing(null); return ok; })}
                            />
                        );
                    }
                    return (
                        <div key={event.id} data-event-source={event.source} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-3">
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                                <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold', google ? 'bg-amber-500/10 text-amber-700' : 'bg-accent/50 text-foreground')} aria-hidden="true">
                                    {google ? 'G' : initials(event.addedBy)}
                                </span>
                                <div className="min-w-0">
                                    {event.sourceUrl ? (
                                        <a href={event.sourceUrl} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium hover:underline">{event.title}</a>
                                    ) : <p className="truncate text-sm font-medium">{event.title}</p>}
                                    <p className="text-xs text-muted-foreground">
                                        {KIND_LABELS[event.kind]} · {google ? 'Added automatically from Google' : event.addedBy ? `Added by ${event.addedBy}` : 'Added by your team'}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3 pl-11 sm:shrink-0 sm:pl-0">
                                <span className="text-xs tabular-nums text-muted-foreground sm:w-44 sm:text-right">{eventDates(event)}</span>
                                <span className="sm:flex sm:w-28 sm:justify-end"><StatusPill event={event} /></span>
                                <div className="relative">
                                    <button
                                        type="button"
                                        aria-label={`More for ${event.title}`}
                                        aria-expanded={menu === event.id}
                                        onClick={() => setMenu(menu === event.id ? null : event.id)}
                                        className={cn('rounded-md p-1 text-muted-foreground hover:bg-muted', (google || !canEdit) && 'invisible')}
                                    >
                                        <MoreHorizontal className="h-4 w-4" />
                                    </button>
                                    {menu === event.id && !google && canEdit && (
                                        <div role="menu" className="absolute right-0 z-10 mt-1 w-28 rounded-md border border-border bg-popover p-1 text-sm shadow-md">
                                            <button type="button" role="menuitem" className="block w-full rounded px-2 py-1 text-left hover:bg-muted" onClick={() => { setMenu(null); setAdding(false); setEditing(event.id); }}>Edit</button>
                                            <button type="button" role="menuitem" disabled={busy} className="block w-full rounded px-2 py-1 text-left text-destructive hover:bg-muted" onClick={() => { setMenu(null); if (window.confirm(`Delete “${event.title}”?`)) void onDelete(event.id); }}>Delete</button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Google events are checked twice a day. An update that’s only announced never shows on a chart until Google says it has started.</p>
        </section>
    );
}
