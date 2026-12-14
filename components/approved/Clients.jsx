'use client';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { ViewTools, SortLabel } from './controls';
import { compareChange } from './useSearch';
export function Clients({ stats, storageKey, Logo, Delta, Spark, fmt, go, days, changeDays }) {
    const labels = ['Client', 'Organic clicks', 'Change', 'Trend'];
    const defaults = {
        hidden: [],
        density: 'Comfortable',
        sort: 1,
        asc: false,
        query: '',
        days: 28,
    };
    const [view, set] = useState(defaults);
    const key = 'seo:clients:query:' + storageKey;
    useEffect(() => {
        try {
            const query = sessionStorage.getItem(key) || '';
            set(current => ({ ...current, query }));
        } catch { /* Keep in-memory filters if session storage is blocked. */ }
    }, [key]);
    function search(query) {
        set({ ...view, query });
        try { sessionStorage.setItem(key, query); } catch { /* Storage is optional. */ }
    }
    const config = { ...view, days };
    const apply = (v) => {
        set(v);
        changeDays(v.days);
    };
    const visible = (i) => !view.hidden.includes(i);
    const filtered = stats
        .filter((x) => x.name.toLowerCase().includes(view.query.trim().toLowerCase()))
        .sort((a, b) => {
            // Preliminary changes sort by value with measured ones; dashes stay last.
            if (view.sort === 2) return compareChange(a.change, b.change, view.asc ? 1 : -1);
            return (view.asc ? 1 : -1) *
                [
                    a.name.localeCompare(b.name),
                    (a.value ?? -1) - (b.value ?? -1),
                    0,
                    a.a.at(-1) - a.a[0] - (b.a.at(-1) - b.a[0]),
                ][view.sort];
        });
    return (
        <>
            <div className="listControls">
                <div className="uiQuery">
                    <Search />
                    <input
                        type="search"
                        aria-label="Search clients"
                        placeholder="Search clients"
                        value={view.query}
                        onChange={(e) => search(e.target.value)}
                    />
                </div>
                <ViewTools
                    storageKey={storageKey}
                    {...{ labels, defaults }}
                    name="Clients"
                    current={config}
                    restore={apply}
                />
            </div>
            <article
                className={'clientList ' + view.density}
                style={{
                    '--cols': ['1.4fr', '1fr', '.86fr', '1fr'].filter((_, i) => visible(i)).join(' '),
                }}
            >
                <div className="list">
                    <div className="row client head">
                        {labels.map(
                            (l, i) =>
                                visible(i) && (
                                    <SortLabel
                                        key={l}
                                        i={i}
                                        label={i === 3 ? 'Trend (' + days + 'd)' : l}
                                        config={config}
                                        apply={apply}
                                    />
                                ),
                        )}
                    </div>
                    {filtered.map(({ name, i, value, change, changeReason, preliminary, a }) => (
                        <button className="row client" key={i} onClick={() => go(1, i)}>
                            <span className="flex">
                                <Logo c={i} />
                                {name}
                            </span>
                            {visible(1) && <span>{fmt(value)}</span>}
                            {visible(2) && <Delta value={change} reason={changeReason} preliminary={preliminary} />}
                            {visible(3) && <Spark a={a} />}
                        </button>
                    ))}
                    {!filtered.length && (
                        <div className="uiEmpty">
                            <Search />
                            No clients match your search.
                            <button className="action" onClick={() => search('')}>
                                Clear search
                            </button>
                        </div>
                    )}
                </div>
            </article>
        </>
    );
}
