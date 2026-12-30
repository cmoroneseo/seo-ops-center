'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { ViewTools, SortLabel } from './controls';
import { compareChange } from './useSearch';
import { calendarSpan } from './Leads';
import { CatchupStatusBadge } from './CatchupStatusBadge';
import { CatchupHoursStatus } from './CatchupHoursStatus';

function useAgencySummary(organizationId, days) {
    const url = organizationId && '/api/whatconverts/summary?' +
        new URLSearchParams({ organizationId, ...calendarSpan(days) });
    const [result, setResult] = useState();
    useEffect(() => {
        if (!url) return;
        setResult(undefined);
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
                if (!response.ok) throw new Error();
                const data = await response.json();
                if (!controller.signal.aborted) setResult({ url, data });
            } catch {
                if (!controller.signal.aborted) setResult({ url, failed: true });
            }
        }
        void load();
        return () => controller.abort();
    }, [url]);
    return result?.url === url ? result : undefined;
}

function leadCell(result, clientId) {
    const client = result?.data?.clients?.[clientId];
    const reason = !result ? 'Loading SEO leads'
        : result.failed ? 'Unable to load SEO leads'
        : !result.data?.connected ? 'WhatConverts not connected'
        : !client || client.syncStatus === 'unmapped' ? 'No WhatConverts profile mapped'
        : client.syncStatus === 'invalid_profile_410' ? 'Profile unreadable (HTTP 410)'
        : client.syncStatus === 'error' ? 'WhatConverts sync failed'
        : client.syncStatus === 'never_synced' ? 'This profile has never synced'
        : !client.isWindowCovered || client.totalLeads == null ? 'Not yet synced for this window'
        : null;
    if (reason) return { count: null, title: reason };
    return {
        count: client.totalLeads,
        title: `Organic ${client.organicLeads} · GBP ${client.gbpLeads}` +
            (client.aiLeads > 0 ? ` · AI ${client.aiLeads}` : '') +
            ` · Qualified calls ${client.qualifiedCalls}`,
    };
}

export function Clients({ stats, organizationId, storageKey, Logo, Delta, Spark, fmt, go, days, changeDays }) {
    const summary = useAgencySummary(organizationId, days);
    // Saved views persist column indexes. Append new fields without renumbering existing ones.
    const labels = ['Client', 'Organic clicks', 'Change', 'Trend', 'SEO Leads'];
    const columns = ['minmax(132px, 1.4fr)', 'minmax(110px, 1fr)', 'minmax(92px, .86fr)',
        'minmax(90px, 1fr)', 'minmax(90px, .8fr)'];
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
        .map(row => ({ ...row, leads: leadCell(summary, row.clientId) }))
        .sort((a, b) => {
            if (view.sort === 4) return compareChange(a.leads.count, b.leads.count, view.asc ? 1 : -1);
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
                    '--cols': columns.filter((_, i) => visible(i)).join(' '),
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
                    {filtered.map(({ name, clientId, i, value, change, changeReason, preliminary, a, leads }) => (
                        <div className="row client" key={clientId}>
                            <button className="clientMain" onClick={() => go(1, i)}>
                                <span className="flex" style={{ flexWrap: 'nowrap' }}>
                                    <Logo c={i} />
                                    <span style={{ whiteSpace: 'nowrap' }}>{name}</span>
                                    <CatchupStatusBadge clientId={clientId} />
                                    <CatchupHoursStatus clientId={clientId} variant="inline" />
                                </span>
                                {visible(1) && <span>{fmt(value)}</span>}
                                {visible(2) && <Delta value={change} reason={changeReason} preliminary={preliminary} />}
                                {visible(3) && <Spark a={a} />}
                            </button>
                            {visible(4) && (
                                <Link className="clientLeads" prefetch={false}
                                    href={'/workspace/' + encodeURIComponent(clientId) + '?source=leads' + (days === 7 ? '&days=7' : '')}
                                    title={leads.title} aria-label={name + ' SEO Leads, ' + fmt(leads.count) + ', ' + leads.title}>
                                    {fmt(leads.count)}
                                </Link>
                            )}
                        </div>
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
