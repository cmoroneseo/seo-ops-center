'use client';

import { useState } from 'react';
import type { ReviewSummary } from '@/lib/dashboard/review-topics';

export function ReviewTopics({client}: {client: string}) {
    const [summary, setSummary] = useState<ReviewSummary>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    async function scan() {
        setBusy(true);
        setError('');
        setSummary(undefined);
        try {
            const result = await fetch('/api/brand-intelligence/reviews?client=' + encodeURIComponent(client),
                {method:'POST', cache:'no-store'});
            if (result.status === 422) {
                setError('Connect a Google Business Profile and select the Total Comfort location first.');
            } else if (result.ok) setSummary(await result.json());
            else throw Error();
        } catch {
            setError('Could not read reviews. Check access to the selected Google location and try again.');
        } finally { setBusy(false); }
    }

    return <section className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold">Total Comfort · Google reviews</h3>
            <button type="button" disabled={busy} onClick={scan}
                className="rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground disabled:opacity-50">
                {busy ? 'Reading reviews…' : summary ? 'Scan again' : 'Scan reviews'}
            </button>
        </div>
        <p className="text-muted-foreground">Find recurring topics in up to 1,000 recent reviews. Nothing from this scan is saved or added to briefs.</p>
        {error && <p role="alert">{error}</p>}
        {summary && <>
            <p role="status" className="font-medium">{summary.scanned} reviews scanned · {summary.written} with comments{summary.limited && ' · More reviews available'}</p>
            {summary.topics.length ? <ul className="space-y-2">
                {summary.topics.map(({label,count}) => <li key={label}>
                    <div className="flex justify-between gap-2"><span>{label}</span><span className="tabular-nums">{count} reviews</span></div>
                    <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:100*count/summary.written+'%'}}/></div>
                </li>)}
            </ul> : <p>No tracked topic appeared in two or more comments.</p>}
            <p className="text-muted-foreground">English keyword matches include praise and complaints. A review can mention several topics. Confirm details with the client before writing about them.</p>
        </>}
    </section>;
}
