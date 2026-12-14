'use client';
import { baseline, includesTask, useBatch } from './power.jsx';
const SearchArt = () => (
    <span className="searchArt" aria-hidden="true">
        <img alt="" src="/seo-ops/search.svg" />
        <img alt="" src="/seo-ops/searchDark.svg" />
    </span>
);
const states = ['To do', 'In progress', 'Completed'],
    tones = ['neutral', 'info', 'success'];
import { ViewTools, SortLabel } from './controls.jsx';
import React, { useState, useEffect, useRef } from 'react';
import {
    Plus,
    Search,
    Columns3,
    List,
    Circle,
    SquareCheckBig,
    Sun,
    Moon,
    AlertCircle,
    CheckCircle2,
    X,
    Layers,
    ChevronDown,
    Users,
    Clock,
    ArrowRight,
    ChevronRight,
    Flag,
} from 'lucide-react';
export function Button({ variant = 'solid', icon: Icon, children, ...props }) {
    return (
        <button type="button" className={'uiButton ' + variant} {...props}>
            {Icon && <Icon />}
            {children}
        </button>
    );
}
export function Routes({ items, active, onChange, label, expanded }) {
    return (
        <div className="uiRoutes" role="navigation" aria-label={label}>
            {items.map((v, i) => (
                <button
                    key={i}
                    aria-expanded={i === items.length - 1 ? expanded : undefined}
                    aria-current={active === i ? 'page' : undefined}
                    onClick={() => onChange(i)}
                >
                    {v}
                </button>
            ))}
        </div>
    );
}
export function Choice({ options, value, onChange, label }) {
    return (
        <div className="uiChoice" role="group" aria-label={label}>
            {options.map(([v, Icon]) => (
                <button key={v} aria-pressed={value === v} onClick={() => onChange(v)}>
                    {Icon && <Icon />}
                    {v}
                </button>
            ))}
        </div>
    );
}
export function Badge({ tone = 'neutral', children }) {
    return (
        <span className={'uiBadge ' + tone}>
            <i />
            {children}
        </span>
    );
}
export function Notice({ text, clear }) {
    useEffect(() => {
        if (text) {
            const id = setTimeout(clear, 3300);
            return () => clearTimeout(id);
        }
    }, [text]);
    return text ? (
        <div className="uiToast" role="status">
            <CheckCircle2 />
            {text}
            <button aria-label="Dismiss" onClick={clear}>
                <X />
            </button>
        </div>
    ) : null;
}
function Empty({ title, detail, action, label }) {
    return (
        <div className="uiEmpty">
            <SearchArt />
            <h3>{title}</h3>
            <p>{detail}</p>
            {action && (
                <Button variant="outline" onClick={action}>
                    {label}
                </Button>
            )}
        </div>
    );
}
function Tick({ done, disabled, title, toggle }) {
    return (
        <button
            className="uiTick"
            disabled={disabled}
            aria-label={(done ? 'Reopen ' : 'Complete ') + title}
            onClick={toggle}
        >
            {done ? <SquareCheckBig /> : <Circle />}
        </button>
    );
}
export function Tasks({
    tasks,
    storageKey,
    classic,
    ids,
    today,
    scope,
    c,
    names,
    owners,
    go,
    edit,
    U,
    filter,
    T,
    Logo,
    allowed = undefined,
    large = false,
    linkedOnly = false,
    startPeriod = 0,
}) {
    const [extra, filterMore] = useState({ ...baseline, period: startPeriod });
    const [localClient, local] = useState(-1);
    const selectedClient = allowed ? (allowed.length === 1 ? allowed[0] : localClient) : c;
    const setClient = (id) => {
        if (allowed) local(id);
        else if (c !== id) go(2, id);
    };
    const pool = allowed || names.map((_, i) => i);
    const [query, Q] = useState(''),
        [mode, M] = useState('List'),
        [priority, P] = useState(''),
        [owner, A] = useState(''),
        [asc, S] = useState(true),
        [sort, sortBy] = useState(5),
        [hidden, hide] = useState([]),
        [density, space] = useState('Comfortable'),
        [notice, N] = useState('');
    const labels = ['Task', 'Client', 'Priority', 'Status', 'Assignee', 'Due date'];
    const defaults = {
        c: -1,
        filter: 'Open',
        query: '',
        mode: 'List',
        priority: '',
        owner: '',
        asc: true,
        sort: 5,
        hidden: [],
        density: 'Comfortable',
        extra: baseline,
    };
    const current = {
        c: selectedClient < 0 ? -1 : ids[selectedClient],
        filter,
        query,
        mode,
        priority,
        owner,
        asc,
        sort,
        hidden,
        density,
        extra:
            allowed && selectedClient === -1 && pool.length < names.length && !extra.clients.length
                ? { ...extra, clients: pool }
                : { ...extra, clients: extra.clients.map((i) => ids[i]) },
    };
    function restore(v) {
        setClient(ids.indexOf(v.c));
        filterMore({
            ...baseline,
            ...v.extra,
            clients: (v.extra?.clients || []).map((id) => ids.indexOf(id)).filter((i) => pool.includes(i)),
        });
        T(v.filter);
        Q(v.query);
        M(v.mode);
        P(v.priority);
        A(v.owner);
        S(v.asc);
        sortBy(v.sort);
        hide(v.hidden);
        space(v.density);
    }
    const statusFor = (t) => (t.done ? 'Completed' : t.blockedReason ? 'Blocked' : t.workflow);
    const value = (t) => {
        switch (sort) {
            case 0:
                return t.title;
            case 1:
                return names[t.c];
            case 2:
                return ['Urgent', 'High', 'Medium', 'Low'].indexOf(t.priority);
            case 3:
                return statusFor(t);
            case 4:
                return owners[t.owner];
            default:
                return t.due || (asc ? '9999' : '');
        }
    };
    const tabs = ['Open', 'Mine', 'In progress', 'Blocked', 'Completed', 'Content', 'All'];
    const match = (t, f) =>
        f === 'Overdue'
            ? !t.done && t.due && t.due < today
            : f === 'Due today'
              ? !t.done && t.due === today
              : f === 'No due date'
                ? !t.done && !t.due
                : f === 'Unassigned'
                  ? !t.done && !t.owner
                  : f === 'To do'
                    ? statusFor(t) === 'To do'
                    : f === 'All' ||
                      (f === 'Open'
                          ? !t.done
                          : f === 'Mine'
                            ? !t.done && t.mine
                            : f === 'Content'
                              ? t.category === 'content'
                              : statusFor(t) === f);
    if (!tabs.includes(filter)) tabs.push(filter);
    const needle = query.trim().toLowerCase();
    const results = React.useMemo(
        () =>
            scope.filter(
                (t) =>
                    (selectedClient < 0 || selectedClient === t.c) &&
                    includesTask(t, extra) &&
                    (!priority || t.priority === priority) &&
                    (!owner || owners[t.owner] === owner) &&
                    [t.title, names[t.c], ...(t.tags ?? [])].join(' ').toLowerCase().includes(needle),
            ),
        [scope, selectedClient, extra, priority, owner, needle, names, owners],
    );
    const list = React.useMemo(
        () =>
            results
                .filter((t) => match(t, filter))
                .sort(
                    (a, b) =>
                        (asc ? 1 : -1) *
                        String(value(a)).localeCompare(String(value(b)), undefined, { numeric: true }),
                ),
        [results, filter, asc, sort, tasks, owners, names],
    );
    const batch = useBatch({
        list,
        tasks,
        U,
        owners,
        names,
        extra,
        scope: pool,
        large,
        statusFor,
        filterKey: JSON.stringify([linkedOnly, selectedClient, filter, query, priority, owner, extra]),
        apply: (f) => {
            if (f.clients.length) {
                setClient(-1);
                T(filter);
            }
            filterMore(f);
        },
    });
    function update(t, next) {
        if (!t || statusFor(t) === 'Blocked' || statusFor(t) === next) return;
        U((old) =>
            old.map((a) =>
                a.id === t.id
                    ? {
                          ...a,
                          done: next === 'Completed',
                          workflow: next === 'Completed' ? a.workflow : next,
                      }
                    : a,
            ),
        );
    }
    const clear = () => {
        filterMore(baseline);
        setClient(-1);
        T('All');
        Q('');
        P('');
        A('');
    };
    function row(t, board = false) {
        const status = statusFor(t),
            blocked = status === 'Blocked';
        return (
            <div
                key={t.id}
                className={
                    'uiTask ' +
                    (board ? 'boardItem' : '') +
                    (batch.active && batch.selected.has(t.id) ? ' marked' : '')
                }
                data-index={batch.shown.indexOf(t)}
                draggable={board && !blocked && !batch.active}
                onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))}
            >
                <div className="taskName">
                    {batch.active ? (
                        batch.checkbox(t)
                    ) : (
                        <Tick
                            title={t.title}
                            done={t.done}
                            disabled={blocked}
                            toggle={() => update(t, t.done ? 'To do' : 'Completed')}
                        />
                    )}
                    <button onClick={() => edit(t)} className={t.done ? 'done' : ''}>
                        {t.title}
                        {t.basecampTodoId && <small className="bcLinkLabel"> · Basecamp</small>}
                    </button>
                </div>
                {(board || !hidden.includes(1)) && (
                    <button className="clientLink" disabled={!t.clientId} onClick={() => go(1, t.c)}>
                        <Logo c={t.c} />
                        {names[t.c]}
                    </button>
                )}
                {(board || !hidden.includes(2)) && (
                    <span className={'uiPriority ' + t.priority}>
                        <Flag />
                        {t.priority}
                    </span>
                )}
                {(board || !hidden.includes(3)) && (
                    <Badge tone={blocked ? 'danger' : tones[states.indexOf(status)]}>{status}</Badge>
                )}
                {(board || !hidden.includes(4)) && (
                    <label className="taskOwner inlineOwner">
                        <b>
                            {owners[t.owner]
                                .split(' ')
                                .map((w) => w[0])
                                .join('')}
                        </b>
                        {owners[t.owner].split(' ')[0]}
                        {t.multiple ? ' +' : ''}
                        <select
                            aria-label={'Assign ' + t.title}
                            disabled={t.multiple}
                            title={t.multiple ? 'Manage multiple assignees in task details' : undefined}
                            value={t.owner}
                            onChange={(e) => {
                                const owner = +e.target.value;
                                U((old) => old.map((x) => (x.id === t.id ? { ...x, owner } : x)));
                            }}
                        >
                            {owners.map((n, i) => (
                                <option key={i} value={i}>
                                    {n}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                {(board || !hidden.includes(5)) && (
                    <label className={'inlineDue ' + (!t.done && t.due && t.due < today ? 'lateDate' : '')}>
                        {!t.due
                            ? 'No date'
                            : new Date(t.due + 'T12:00').toLocaleDateString('en-US', {
                                  month: 'short',
                                  day: 'numeric',
                              })}
                        <input
                            type="date"
                            onClick={(e) => {
                                if (e.target.showPicker) e.target.showPicker();
                            }}
                            aria-label={'Due date for ' + t.title}
                            value={t.due || ''}
                            onChange={(e) => {
                                const due = e.target.value;
                                {
                                    U((old) => old.map((x) => (x.id === t.id ? { ...x, due } : x)));
                                }
                            }}
                        />
                    </label>
                )}
            </div>
        );
    }
    return (
        <div className="taskHub" ref={batch.root}>
            <div className="taskFilters" role="group" aria-label="Task filters">
                {tabs.map((f) => (
                    <button key={f} aria-pressed={filter === f} onClick={() => T(f)}>
                        {f}
                        <small>{results.filter((t) => match(t, f)).length.toLocaleString()}</small>
                    </button>
                ))}
            </div>
            <div className="uiTools">
                <div className="uiQuery">
                    <Search />
                    <input
                        type="search"
                        placeholder="Search tasks"
                        aria-label="Search tasks"
                        value={query}
                        onChange={(e) => Q(e.target.value)}
                    />
                </div>
                <select
                    aria-label="Client filter"
                    value={selectedClient}
                    disabled={pool.length === 1}
                    onChange={(e) => {
                        filterMore({ ...extra, clients: [] });
                        setClient(+e.target.value);
                        T(filter);
                    }}
                >
                    <option value={-1}>
                        {extra.clients.length
                            ? extra.clients.length + ' clients'
                            : allowed
                              ? 'Selected clients'
                              : 'All clients'}
                    </option>
                    {names.map(
                        (n, i) =>
                            pool.includes(i) && (
                                <option key={i} value={i}>
                                    {n}
                                </option>
                            ),
                    )}
                </select>
                <select aria-label="Priority filter" value={priority} onChange={(e) => P(e.target.value)}>
                    <option value="">All priorities</option>
                    {['Urgent', 'High', 'Medium', 'Low'].map((n) => (
                        <option key={n}>{n}</option>
                    ))}
                </select>
                <select aria-label="Owner filter" value={owner} onChange={(e) => A(e.target.value)}>
                    <option value="">All owners</option>
                    {owners.map((n, index) => (
                        <option key={index}>{n}</option>
                    ))}
                </select>
                <ViewTools
                    classic={classic}
                    storageKey={storageKey}
                    scope={allowed}
                    name="Tasks"
                    {...{ current, defaults, restore, labels }}
                />
                <Choice
                    label="Task layout"
                    value={mode}
                    onChange={M}
                    options={[
                        ['List', List],
                        ['Board', Columns3],
                    ]}
                />
            </div>
            {batch.controls}
            {!list.length ? (
                <article>
                    <Empty
                        title="No tasks match these filters"
                        detail="Clear filters to see all tasks."
                        label="Clear filters"
                        action={clear}
                    />
                </article>
            ) : mode === 'List' ? (
                <article
                    className={'taskList ' + density}
                    style={{
                        '--cols': ['minmax(165px,1fr)', '13%', '11%', '13%', '12%', '105px']
                            .filter((_, i) => !hidden.includes(i))
                            .join(' '),
                    }}
                >
                    <div className="uiTask uiHead">
                        {labels.map(
                            (label, i) =>
                                !hidden.includes(i) && (
                                    <SortLabel
                                        key={label}
                                        {...{ label, i }}
                                        config={current}
                                        apply={restore}
                                    />
                                ),
                        )}
                    </div>
                    {batch.shown.map((t) => row(t))}
                </article>
            ) : (
                <div className="taskBoard">
                    {states.map((s, i) => {
                        const subset = batch.shown.filter(
                            (t) => statusFor(t) === s || (!i && statusFor(t) === 'Blocked'),
                        );
                        return (
                            <div
                                className="taskLane"
                                key={s}
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    update(
                                        list.find(
                                            (t) => String(t.id) === e.dataTransfer.getData('text/plain'),
                                        ),
                                        s,
                                    );
                                }}
                            >
                                <h3>
                                    {s} <small>{subset.length}</small>
                                </h3>
                                {subset.map((t) => row(t, true))}
                            </div>
                        );
                    })}
                </div>
            )}
            {batch.pager}
            <Notice text={notice} clear={() => N('')} />
        </div>
    );
}
