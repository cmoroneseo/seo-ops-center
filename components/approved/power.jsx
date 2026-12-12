'use client';
import React, { useState, useEffect, useRef } from 'react';
import {
    ChevronLeft,
    ChevronRight,
    Keyboard,
    ListChecks,
    X,
    Undo2,
    ArrowRight,
    Check,
    Filter,
} from 'lucide-react';

import { localDateKey } from '@/lib/tasks/my-tasks';
const periods = ['Any deadline', 'Overdue', 'Today', 'Next 7 days', 'Custom range'];
const types = ['All work', 'Content', 'Technical', 'Links', 'Local', 'Other'];
export const baseline = { period: 0, from: '', to: '', type: 0, clients: [] };
export function includesTask(t, f) {
    const today = localDateKey(),
        week = new Date();
    week.setDate(week.getDate() + 7);
    const type = ['', 'content', 'technical', 'links', 'local'].indexOf(t.category);
    if (f.period && !t.due) return false;
    if ((f.clients.length && !f.clients.includes(t.c)) || (f.type && (type > 0 ? type : 5) !== f.type))
        return false;
    return [
        true,
        !t.done && t.due < today,
        t.due === today,
        !t.done && t.due >= today && t.due < localDateKey(week),
        (!f.from || t.due >= f.from) && (!f.to || t.due <= f.to),
    ][f.period];
}
export function Pager({ page, total, size, onPage, onSize, unit = 'tasks' }) {
    const count = Math.ceil(total / size);
    if (!total) return null;
    return (
        <div className="powerPager">
            <span>
                {(page * size + 1).toLocaleString()}–{Math.min(total, (page + 1) * size).toLocaleString()} of{' '}
                {total.toLocaleString()} {unit}
            </span>
            <div>
                <select
                    aria-label={unit + ' per page'}
                    value={size}
                    onChange={(e) => onSize(+e.target.value)}
                >
                    {[25, 50, 100].map((n) => (
                        <option key={n} value={n}>
                            {n} / page
                        </option>
                    ))}
                </select>
                <button
                    aria-label="Previous page"
                    className="icon"
                    disabled={!page}
                    onClick={() => onPage(page - 1)}
                >
                    <ChevronLeft />
                </button>
                <span>
                    {page + 1} / {count}
                </span>
                <button
                    aria-label="Next page"
                    className="icon"
                    disabled={page + 1 >= count}
                    onClick={() => onPage(page + 1)}
                >
                    <ChevronRight />
                </button>
            </div>
        </div>
    );
}
export function CheckBox({ label, checked, mixed, onChange }) {
    return (
        <input
            className="powerCheck"
            type="checkbox"
            aria-label={label}
            ref={(el) => {
                if (el) el.indeterminate = !!mixed;
            }}
            checked={checked}
            onChange={onChange}
        />
    );
}
function Head({ children, dialog }) {
    return (
        <h2 className="flex">
            {children}
            <button
                type="button"
                aria-label="Close"
                className="push icon"
                onClick={() => dialog.current.close()}
            >
                <X />
            </button>
        </h2>
    );
}
function Filters({ names, value, apply, scope }) {
    const ref = useRef();
    const [draft, set] = useState(value),
        [search, Q] = useState('');
    const change = (patch) => set((old) => ({ ...old, ...patch }));
    const invalid =
        draft.period === 4 &&
        ((!draft.from && !draft.to) || (draft.from && draft.to && draft.from > draft.to));
    const summary = [
        value.clients.length ? value.clients.length + ' clients' : '',
        value.period ? periods[value.period] : '',
        value.type ? types[value.type] : '',
    ].filter(Boolean);
    return (
        <>
            <button
                className={'action ' + (summary.length ? 'applied' : '')}
                onClick={() => {
                    set(value);
                    Q('');
                    ref.current.showModal();
                }}
            >
                <Filter />
                Filters{summary.length ? ' · ' + summary.length : ''}
            </button>
            {summary.length > 0 && (
                <button className="resetPower" title="Clear advanced filters" onClick={() => apply(baseline)}>
                    {summary.join(' · ')}
                    <X />
                </button>
            )}
            <dialog className="drawer" ref={ref} aria-label="Advanced task filters">
                <Head dialog={ref}>Task filters</Head>
                <p>Combine filters and save them under View options.</p>
                <fieldset>
                    <legend>Deadline</legend>
                    <select
                        aria-label="Deadline"
                        value={draft.period}
                        onChange={(e) => change({ period: +e.target.value })}
                    >
                        {periods.map((n, i) => (
                            <option key={n} value={i}>
                                {n}
                            </option>
                        ))}
                    </select>
                    {draft.period === 4 && (
                        <div className="dateFields">
                            {['from', 'to'].map((key, i) => (
                                <label key={key}>
                                    {i ? 'Through' : 'From'}
                                    <input
                                        type="date"
                                        value={draft[key]}
                                        onChange={(e) => change({ [key]: e.target.value })}
                                    />
                                </label>
                            ))}
                        </div>
                    )}
                    {invalid && <p role="alert">Choose a start or end date and check their order.</p>}
                </fieldset>
                <label>
                    Work type
                    <select value={draft.type} onChange={(e) => change({ type: +e.target.value })}>
                        {types.map((v, i) => (
                            <option key={v} value={i}>
                                {v}
                            </option>
                        ))}
                    </select>
                </label>
                <fieldset>
                    <legend>Clients · {draft.clients.length || 'All'}</legend>
                    <input
                        type="search"
                        aria-label="Find clients to include"
                        placeholder="Find a client"
                        value={search}
                        onChange={(e) => Q(e.target.value)}
                    />
                    <div className="clientOptions">
                        {names.map(
                            (n, i) =>
                                scope.includes(i) &&
                                n.toLowerCase().includes(search.toLowerCase().trim()) && (
                                    <label className="optionRow" key={i}>
                                        <input
                                            type="checkbox"
                                            checked={draft.clients.includes(i)}
                                            onChange={(e) =>
                                                change({
                                                    clients: e.target.checked
                                                        ? [...draft.clients, i]
                                                        : draft.clients.filter((v) => v !== i),
                                                })
                                            }
                                        />
                                        {n}
                                    </label>
                                ),
                        )}
                    </div>
                    <button className="powerLink" onClick={() => change({ clients: [] })}>
                        Include all clients in view
                    </button>
                </fieldset>
                <div className="drawerEnd">
                    <button
                        onClick={() => {
                            set(baseline);
                            Q('');
                        }}
                    >
                        Reset filters
                    </button>
                    <button
                        className="action primary push"
                        disabled={!!invalid}
                        onClick={() => {
                            apply(draft);
                            ref.current.close();
                        }}
                    >
                        Apply filters
                    </button>
                </div>
            </dialog>
        </>
    );
}
const shortcuts = [
    ['/', 'Search tasks'],
    ['J / K', 'Move down or up'],
    ['X', 'Select or deselect the focused task'],
    ['Shift + click', 'Select a range on this page'],
    ['E', 'Edit selected tasks'],
    ['Enter', 'Open a focused task'],
    ['[ / ]', 'Previous or next page'],
    ['Esc', 'Clear selection'],
    ['?', 'Show shortcuts'],
    ['⌘ / Ctrl + K', 'Open command center'],
];
const empty = { owner: '', priority: '', due: '', status: '' };
export function useBatch({
    list,
    tasks,
    U,
    filterKey,
    owners,
    names,
    scope,
    extra,
    apply,
    large,
    statusFor,
}) {
    const [size, limit] = useState(25),
        [index, pageTo] = useState(0),
        [selection, select] = useState(new Set()),
        [active, enable] = useState(false);
    const [shortcutsOn, shortcutsSet] = useState(true);
    const [fields, set] = useState(empty),
        [receipt, save] = useState(null);
    const anchor = useRef(null),
        dialog = useRef(),
        help = useRef(),
        root = useRef();
    const page = Math.max(0, Math.min(index, Math.ceil(list.length / size) - 1));
    const shown = list.slice(page * size, page * size + size);
    const selected = list.filter((t) => selection.has(t.id));
    const all = shown.length > 0 && shown.every((t) => selection.has(t.id));
    function reset() {
        enable(false);
        select(new Set());
        anchor.current = null;
    }
    useEffect(() => {
        reset();
        pageTo(0);
    }, [filterKey]);
    useEffect(() => {
        anchor.current = null;
    }, [page, size]);
    function toggle(t, range) {
        const start = shown.findIndex((a) => a.id === anchor.current),
            end = shown.indexOf(t);
        const next = new Set(selection);
        if (range && start !== -1) {
            shown.slice(Math.min(start, end), Math.max(start, end) + 1).forEach((a) => next.add(a.id));
        } else if (next.has(t.id)) next.delete(t.id);
        else next.add(t.id);
        anchor.current = t.id;
        enable(true);
        select(next);
    }
    function open() {
        if (!selected.length || selected.length > 100) return;
        set(empty);
        dialog.current.showModal();
    }
    function step(n) {
        if (n < 0 || n >= Math.ceil(list.length / size)) return;
        pageTo(n);
        root.current.scrollIntoView({ block: 'start' });
    }
    useEffect(() => {
        function key(e) {
            if (
                e.isComposing ||
                !root.current?.contains(e.target) ||
                document.querySelector('dialog[open]') ||
                e.altKey ||
                e.metaKey ||
                e.ctrlKey ||
                e.target.closest('input:not(.powerCheck),select,textarea,[contenteditable=true]')
            )
                return;
            const k = e.key.toLowerCase();
            if (!shortcutsOn && k !== 'escape') return;
            if (k === '/') {
                e.preventDefault();
                root.current.querySelector('.uiQuery input').focus();
                return;
            }
            if (k === '?') {
                e.preventDefault();
                help.current.showModal();
                return;
            }
            if (k === 'escape') {
                reset();
                return;
            }
            if (k === 'e') {
                open();
                return;
            }
            if (k === '[' || k === ']') {
                step(page + (k === ']' ? 1 : -1));
                return;
            }
            const entries = [...root.current.querySelectorAll('.taskName button:last-child')];
            const at = entries.indexOf(document.activeElement);
            if (k === 'j' || k === 'k') {
                e.preventDefault();
                entries[
                    at < 0 ? 0 : Math.min(entries.length - 1, Math.max(0, at + (k === 'j' ? 1 : -1)))
                ]?.focus();
            }
            if (k === 'x' && at >= 0) {
                const task = shown[Number(entries[at].closest('[data-index]').dataset.index)];
                if (task) toggle(task, false);
            }
        }
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    });
    const blocked = (t) => !!t.blockedReason;
    const changed = new Map();
    for (const t of selected) {
        const next = { ...t };
        if (fields.owner !== '' && !t.multiple) next.owner = +fields.owner;
        if (fields.priority) next.priority = fields.priority;
        if (fields.due) next.due = fields.due;
        if (fields.status && !blocked(t) && fields.status !== statusFor(t)) {
            next.done = fields.status === 'Completed';
            if (!next.done) next.workflow = fields.status;
        }
        if (['owner', 'priority', 'due', 'done', 'workflow'].some((k) => next[k] !== t[k]))
            changed.set(t.id, { prev: t, next });
    }
    async function commit() {
        if (!changed.size) return;
        const count = await U((old) => old.map((t) => changed.get(t.id)?.next || t));
        if (count) save({ size: count });
        reset();
        dialog.current?.close();
    }
    const count = selected.length;
    const clientCount = new Set(selected.map((t) => t.c)).size;
    const controls = (
        <>
            <div className="powerTools">
                <Filters {...{ names, scope, apply }} value={extra} />
                <button
                    className={'action ' + (active ? 'applied' : '')}
                    aria-pressed={active}
                    onClick={() => (active ? reset() : enable(true))}
                >
                    <ListChecks />
                    {active ? 'Exit selection' : 'Select tasks'}
                </button>
                <button
                    className="icon"
                    aria-label="Keyboard shortcuts"
                    title="Keyboard shortcuts (?)"
                    onClick={() => help.current.showModal()}
                >
                    <Keyboard />
                </button>
                <small className="push">
                    {list.length.toLocaleString()} tasks · {new Set(list.map((t) => t.c)).size} clients
                </small>
            </div>
            {active && (
                <div className="selectionBar">
                    <label className="flex">
                        <CheckBox
                            label="Select page"
                            checked={all}
                            mixed={!all && shown.some((t) => selection.has(t.id))}
                            onChange={() => {
                                anchor.current = null;
                                const next = new Set(selection);
                                shown.forEach((t) => (all ? next.delete(t.id) : next.add(t.id)));
                                select(next);
                            }}
                        />
                        Page
                    </label>
                    <strong aria-live="polite">{count.toLocaleString()} selected</strong>
                    {count < list.length && (
                        <button className="powerLink" onClick={() => select(new Set(list.map((t) => t.id)))}>
                            Select all {list.length.toLocaleString()} loaded results
                        </button>
                    )}
                    {count > 0 && (
                        <button
                            onClick={() => {
                                select(new Set());
                                anchor.current = null;
                            }}
                        >
                            Clear
                        </button>
                    )}
                    {count > 100 && <small>Select up to 100 tasks per edit.</small>}
                    <button
                        className="action primary push"
                        disabled={!count || count > 100}
                        title={count > 100 ? 'Select up to 100 tasks per edit' : undefined}
                        onClick={open}
                    >
                        Bulk edit
                        <ArrowRight />
                    </button>
                </div>
            )}
            {receipt && (
                <div className="receipt" role="status">
                    <Check />
                    Updated {receipt.size.toLocaleString()} {receipt.size === 1 ? 'task' : 'tasks'}
                    <button className="icon" aria-label="Dismiss update" onClick={() => save(null)}>
                        <X />
                    </button>
                </div>
            )}
            <dialog className="drawer" ref={dialog} aria-label="Bulk edit tasks">
                <Head dialog={dialog}>Bulk edit tasks</Head>
                <div className="batchIntro">
                    <strong>
                        {count.toLocaleString()} {count === 1 ? 'task' : 'tasks'} · {clientCount}{' '}
                        {clientCount === 1 ? 'client' : 'clients'}
                    </strong>
                    <p>
                        {[...new Set(selected.map((t) => names[t.c]))].slice(0, 4).join(', ')}
                        {clientCount > 4 ? ' and ' + (clientCount - 4) + ' more' : ''}
                    </p>
                </div>
                <form
                    className="stack"
                    onSubmit={(e) => {
                        e.preventDefault();
                        commit();
                    }}
                >
                    {[
                        ['owner', 'Assignee', owners],
                        ['priority', 'Priority', ['Urgent', 'High', 'Medium', 'Low']],
                    ].map(([key, label, opts]) => (
                        <label key={key}>
                            {label}
                            <select
                                value={fields[key]}
                                onChange={(e) => set({ ...fields, [key]: e.target.value })}
                            >
                                <option value="">No change</option>
                                {opts.map((v, i) => (
                                    <option key={v} value={key === 'owner' ? i : v}>
                                        {v}
                                    </option>
                                ))}
                            </select>
                        </label>
                    ))}
                    <label>
                        Due date
                        <input
                            type="date"
                            value={fields.due}
                            onChange={(e) => set({ ...fields, due: e.target.value })}
                        />
                    </label>
                    <p>Blank fields stay unchanged. Tasks with multiple assignees keep their owners.</p>
                    <p>Assignment changes may send notifications. Review changes before saving.</p>
                    <details>
                        <summary>Review changes · {changed.size.toLocaleString()} tasks</summary>
                        <Review key={JSON.stringify(fields)} {...{ changed, names, owners, statusFor }} />
                    </details>
                    <div className="drawerEnd">
                        <button type="button" onClick={() => dialog.current.close()}>
                            Cancel
                        </button>
                        <button type="submit" className="action primary push" disabled={!changed.size}>
                            Update {changed.size.toLocaleString()} {changed.size === 1 ? 'task' : 'tasks'}
                        </button>
                    </div>
                </form>
            </dialog>
            <dialog ref={help} aria-label="Task keyboard shortcuts">
                <Head dialog={help}>Task shortcuts</Head>
                <label className="optionRow">
                    <input
                        type="checkbox"
                        checked={shortcutsOn}
                        onChange={(e) => shortcutsSet(e.target.checked)}
                    />
                    Enable single-key shortcuts in this view
                </label>
                {shortcuts.map(([k, v]) => (
                    <div key={k} className="optionRow">
                        {v}
                        <kbd className="push">{k}</kbd>
                    </div>
                ))}
            </dialog>
        </>
    );
    return {
        root,
        shown,
        controls,
        active,
        selected: selection,
        checkbox: (t) => (
            <CheckBox
                label={'Select ' + names[t.c] + ' ' + t.title}
                checked={selection.has(t.id)}
                onChange={(e) => toggle(t, e.nativeEvent.shiftKey)}
            />
        ),
        pager:
            list.length > 25 ? (
                <Pager
                    {...{ page, size }}
                    total={list.length}
                    onPage={step}
                    onSize={(n) => {
                        limit(n);
                        pageTo(0);
                    }}
                />
            ) : null,
    };
}

function Review({ changed, names, owners, statusFor }) {
    const [page, setPage] = useState(0);
    const start = page * 10;
    const records = [...changed.values()].slice(start, start + 10);
    const props = (t) => [owners[t.owner], t.priority, t.due, statusFor(t)];
    return (
        <>
            {changed.size > 10 && (
                <div className="powerPager">
                    <button
                        type="button"
                        aria-label="Previous changes"
                        disabled={!page}
                        onClick={() => setPage(page - 1)}
                    >
                        <ChevronLeft />
                    </button>
                    {start + 1}–{start + records.length} of {changed.size.toLocaleString()}
                    <button
                        type="button"
                        aria-label="Next changes"
                        disabled={start + 10 >= changed.size}
                        onClick={() => setPage(page + 1)}
                    >
                        <ChevronRight />
                    </button>
                </div>
            )}
            <div className="reviewList" key={page}>
                {records.map(({ prev, next }) => (
                    <p key={next.id}>
                        <b>{names[next.c]}</b> · {next.title}
                        {props(prev).map((before, i) => {
                            const after = props(next)[i];
                            return (
                                before !== after && (
                                    <span key={i} className="previewField">
                                        {['Assignee', 'Priority', 'Due', 'Status'][i]} · {before} →{' '}
                                        <strong>{after}</strong>
                                    </span>
                                )
                            );
                        })}
                    </p>
                ))}
            </div>
        </>
    );
}
