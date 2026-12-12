'use client';
import React, { useRef, useState, useEffect } from 'react';
import {
    SlidersHorizontal,
    BookmarkPlus,
    Trash2,
    ArrowUp,
    ArrowDown,
    X,
    Search,
    CornerDownLeft,
    Plus,
    Layers,
    SquareCheckBig,
    FileText,
    ArrowUpRight,
    LayoutDashboard,
    ChartNoAxesCombined,
    Globe,
    SunMoon,
    ArrowUpDown,
} from 'lucide-react';

function stored(key, fallback) {
    try {
        const v = JSON.parse(localStorage.getItem(key));
        return Array.isArray(v) ? v : fallback;
    } catch {
        return fallback;
    }
}
function save(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}
function Close({ dialog }) {
    return (
        <button type="button" className="push icon" aria-label="Close" onClick={() => dialog.current.close()}>
            <X />
        </button>
    );
}
export function ViewTools({ name, labels, current, restore, defaults, scope, storageKey, classic }) {
    const key = 'seo-ops-views-' + storageKey + ':' + name;
    const dialog = useRef();
    const [saved, update] = useState(() => stored(key, []).filter((v) => v?.value?.hidden && v.name));
    const [title, set] = useState(''),
        [message, notify] = useState(''),
        [last, selected] = useState('');
    const available = saved.filter(
        ({ value }) =>
            !scope ||
            ((value.c < 0 || scope.includes(value.c)) &&
                (value.extra?.clients || []).every((c) => scope.includes(c))),
    );
    const matches = available.filter((v) => JSON.stringify(v.value) === JSON.stringify(current));
    const active = matches.find((v) => v.name === last) || matches.at(-1);
    function commit(next) {
        if (!save(key, next)) {
            notify('Browser storage is unavailable. Allow site storage and try again.');
            return false;
        }
        update(next);
        notify('');
        return true;
    }
    const duplicate = saved.some((v) => v.name.toLowerCase() === title.trim().toLowerCase());
    return (
        <div className="viewTools">
            <select
                aria-label="Saved views"
                value={active?.name || ''}
                onChange={(e) => {
                    selected(e.target.value);
                    restore(saved.find((v) => v.name === e.target.value)?.value || defaults);
                }}
            >
                <option value="" disabled>
                    {active
                        ? 'Saved views'
                        : JSON.stringify(current) === JSON.stringify(defaults)
                          ? 'Default view'
                          : 'Custom view'}
                </option>
                <option value="__default">Reset view</option>
                {available.map((v) => (
                    <option key={v.name}>{v.name}</option>
                ))}
            </select>
            <button
                className="action"
                onClick={() => {
                    notify('');
                    set('');
                    dialog.current.showModal();
                }}
            >
                <SlidersHorizontal />
                View options
            </button>
            <dialog ref={dialog} className="drawer" aria-label={name + ' view options'}>
                <h2 className="flex">
                    View options
                    <Close dialog={dialog} />
                </h2>
                {classic && (
                    <button
                        className="action"
                        onClick={() => {
                            dialog.current.close();
                            classic();
                        }}
                    >
                        Calendar & templates
                    </button>
                )}
                <p>Adjust the {name.toLowerCase()} list. Changes appear immediately.</p>
                <fieldset>
                    <legend>Row density</legend>
                    <div className="uiChoice">
                        {['Comfortable', 'Compact'].map((d) => (
                            <button
                                key={d}
                                aria-pressed={current.density === d}
                                onClick={() => restore({ ...current, density: d })}
                            >
                                {d}
                            </button>
                        ))}
                    </div>
                </fieldset>
                <fieldset>
                    <legend>Columns</legend>
                    {labels.map((n, i) => (
                        <label key={n} className="optionRow">
                            <input
                                type="checkbox"
                                disabled={!i}
                                checked={!current.hidden.includes(i)}
                                onChange={(e) =>
                                    restore({
                                        ...current,
                                        hidden: e.target.checked
                                            ? current.hidden.filter((j) => j !== i)
                                            : [...current.hidden, i].sort(),
                                        sort: current.sort === i ? 0 : current.sort,
                                    })
                                }
                            />
                            {n}
                            {!i && <small className="push">Required</small>}
                        </label>
                    ))}
                </fieldset>
                <fieldset>
                    <legend>Sort by</legend>
                    <div className="flex">
                        <select
                            aria-label="Sort field"
                            value={current.sort}
                            onChange={(e) => restore({ ...current, sort: +e.target.value })}
                        >
                            {labels.map(
                                (l, i) =>
                                    !current.hidden.includes(i) && (
                                        <option key={l} value={i}>
                                            {l}
                                        </option>
                                    ),
                            )}
                        </select>
                        <button className="action" onClick={() => restore({ ...current, asc: !current.asc })}>
                            {current.asc ? <ArrowUp /> : <ArrowDown />}
                            {current.asc ? 'Ascending' : 'Descending'}
                        </button>
                    </div>
                </fieldset>
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (!title.trim()) return;
                        const next = [
                            ...saved.filter((v) => v.name.toLowerCase() !== title.trim().toLowerCase()),
                            { name: title.trim(), value: current },
                        ];
                        if (commit(next)) {
                            selected(title.trim());
                            set('');
                            dialog.current.close();
                        }
                    }}
                >
                    <label>
                        Save current view
                        <input
                            required
                            maxLength={36}
                            value={title}
                            placeholder="View name"
                            onChange={(e) => set(e.target.value)}
                        />
                    </label>
                    <p>Includes your current filters, layout and sort order.</p>
                    <button
                        className="action primary"
                        disabled={!title.trim() || title.trim() === '__default'}
                    >
                        <BookmarkPlus />
                        {duplicate ? 'Replace view' : 'Save view'}
                    </button>
                </form>
                {message && <p role="alert">{message}</p>}
                {available.map((v) => (
                    <div className="optionRow" key={v.name}>
                        <button
                            onClick={() => {
                                selected(v.name);
                                restore(v.value);
                                dialog.current.close();
                            }}
                        >
                            {v.name}
                        </button>
                        <button
                            aria-label={'Delete view ' + v.name}
                            className="push icon"
                            onClick={() => commit(saved.filter((x) => x !== v))}
                        >
                            <Trash2 />
                        </button>
                    </div>
                ))}
                <div className="drawerEnd">
                    <button onClick={() => restore(defaults)}>Reset view</button>
                    <button className="action push" onClick={() => dialog.current.close()}>
                        Done
                    </button>
                </div>
            </dialog>
        </div>
    );
}
export function SortLabel({ label, i, config, apply }) {
    const selected = config.sort === i;
    return (
        <button
            className={selected ? 'ordered' : ''}
            aria-label={label + (selected ? (config.asc ? ', ascending' : ', descending') : '')}
            onClick={() => apply({ ...config, sort: i, asc: selected ? !config.asc : true })}
        >
            {label}
            {!selected ? <ArrowUpDown /> : config.asc ? <ArrowUp /> : <ArrowDown />}
        </button>
    );
}
