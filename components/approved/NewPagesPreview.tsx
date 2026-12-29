'use client';

import { useEffect, useState } from 'react';
import type { NewPageGroup, NewPagesPayload, NewPagesResult } from '@/lib/search-reporting/new-pages';

const reasons: Record<Exclude<NewPagesResult, { status: 'ok' }>['reason'], string> = {
    inactive_client: 'This client is inactive or still onboarding. The preview is available for active clients only.',
    no_property: 'Connect a Search Console property to see newly seen pages.',
    no_domain: 'A client domain is needed to identify pages on this site.',
    no_history: 'There is no final Search Console page history yet.',
    short_history: 'There are too few days of history before the detection window to identify new pages reliably.',
    stale: 'Search Console history is out of date.',
    gappy: 'Too many days are missing from Search Console history to identify new pages reliably.',
    page_limited: 'Search Console truncated the page list on one or more days. Older pages could look new.',
    read_failed: 'The full Search Console history could not be loaded. Try again later.',
};

export function NewPagesPreview({ clientId }: { clientId: string }) {
    const [data, setData] = useState<NewPagesPayload>();
    useEffect(() => {
        const controller = new AbortController();
        const url = '/api/search-reporting/tracked-pages/new-pages?clientId=' + encodeURIComponent(clientId);
        fetch(url, { signal: controller.signal, cache: 'no-store', redirect: 'error' }).then(async response => {
            if (!response.ok) throw Error();
            const payload: NewPagesPayload = await response.json();
            if (!controller.signal.aborted) setData(payload);
        }).catch(() => {
            if (!controller.signal.aborted) setData({ enabled: true, status: 'unavailable', reason: 'read_failed' });
        });
        return () => controller.abort();
    }, [clientId]);

    if (data?.enabled === false) return null;
    return <section className="rounded-xl border bg-card p-4 space-y-3" aria-label="Newly seen pages (preview)">
        <h3>Newly seen pages (preview)</h3>
        {!data ? <p role="status">Checking Search Console history…</p>
            : data.status !== 'ok' ? <p role="status">{reasons[data.reason]}</p>
            : <NewPageResults data={data} />}
    </section>;
}

function NewPageResults({ data }: { data: Extract<NewPagesResult, { status: 'ok' }> }) {
    const { products } = data;
    return <>
        <header className="space-y-1 text-sm">
            <p>Detection window {data.windowStart} – {data.dataThrough} · Prior history starts {data.historyStart} · Data through {data.dataThrough}</p>
            <p className="text-muted-foreground">The first stored Search Console impression is not a confirmed live date.
                Impressions and clicks are totals since that day.</p>
        </header>
        {data.totalMatching > 0
            ? <NewPageTable group={data} label="Newly seen pages" />
            : products.totalMatching === 0 && <p role="status">No newly seen pages met the impression threshold in this window.</p>}
        {products.totalMatching > 0 && <details className="space-y-3">
            <summary className="cursor-pointer">Product pages ({products.totalMatching.toLocaleString()})</summary>
            <NewPageTable group={products} label="Product pages" />
        </details>}
    </>;
}

function NewPageTable({ group, label }: { group: NewPageGroup; label: string }) {
    const { rows, totalMatching, capped } = group;
    return <>
        <p>{capped ? 'Showing ' + rows.length + ' of ' : ''}{totalMatching.toLocaleString()} {totalMatching === 1 ? 'page' : 'pages'}</p>
        <div className="overflow-x-auto">
            <table className="w-full text-right tabular-nums" aria-label={label}>
                <thead><tr>
                    <th className="p-2 text-left">Page</th>
                    <th className="p-2">First Search Console impression</th>
                    <th className="p-2">Impressions</th>
                    <th className="p-2">Clicks</th>
                    <th className="p-2">Already tracked</th>
                </tr></thead>
                <tbody>{rows.map(row => <tr key={row.pageKey} className="border-t">
                    <td className="p-2 text-left"><a className="break-all text-[var(--ops-link)]" href={row.url}
                        target="_blank" rel="noopener noreferrer">{row.pageKey}</a></td>
                    <td className="p-2 whitespace-nowrap">{row.firstSeen}</td>
                    <td className="p-2">{row.impressions.toLocaleString()}</td>
                    <td className="p-2">{row.clicks.toLocaleString()}</td>
                    <td className="p-2">{row.alreadyTracked ? 'Yes' : 'No'}</td>
                </tr>)}</tbody>
            </table>
        </div>
    </>;
}
