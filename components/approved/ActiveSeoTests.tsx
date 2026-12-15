'use client';

import Link from 'next/link';
import { ArrowRight, ChevronRight, FlaskConical } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDayWithYear } from '@/lib/change-log/time';
import { resultLabel, type TimelineItem } from '@/lib/change-log/types';
import { formatHeadlinePct } from '@/lib/change-log/list';
import { testPreview } from '@/lib/dashboard/test-preview';

export function ActiveSeoTests({ clientId }: { clientId: string }) {
    const [items, setItems] = useState<TimelineItem[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = useState(0);
    const root = '/workspace/' + encodeURIComponent(clientId) + '?tab=changes';
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch('/api/clients/' + encodeURIComponent(clientId) + '/changes', {
                    signal: controller.signal, cache: 'no-store',
                });
                if (!response.ok) throw new Error();
                const data = await response.json();
                if (!Array.isArray(data.items) || data.setup === 'missing') throw new Error();
                if (!controller.signal.aborted) setItems(data.items);
            } catch {
                if (!controller.signal.aborted) setFailed(true);
            }
        }
        void load();
        return () => controller.abort();
    }, [clientId, attempt]);

    const { active, preview } = testPreview(items ?? []);
    return (
        <article className="ops-test-widget">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2><FlaskConical aria-hidden /> Active SEO Tests {items && <span>{active}</span>}</h2>
                <Link href={root}>View all tests <ArrowRight aria-hidden /></Link>
            </div>
            {failed ? <p role="alert">Couldn’t load SEO tests. <button onClick={() => {
                setFailed(false);
                retry(n => n + 1);
            }}>Retry</button></p> : !items ? <p role="status">Loading tests…</p>
                : !items.length ? <p>No tests yet. Open SEO Tests to measure your first change.</p>
                : preview.map(item => {
                    const pct = formatHeadlinePct(item.headlinePct);
                    return <Link className="ops-test-record" key={item.id} href={root + '&change=' + encodeURIComponent(item.id)}>
                        <strong>{item.title}</strong>
                        <span>{item.verdict ? resultLabel(item.verdict, item.estimate) : 'Comparison unavailable'}
                            {pct && ' · ' + pct.slice(0, -1) + ' pp'}
                            {item.headlineDays && ' · ' + item.headlineDays + ' days'}
                        </span>
                        <span>{item.nextCheckOn
                            ? 'Next check · ' + formatDayWithYear(item.nextCheckOn)
                            : 'Completed'}</span>
                        <ChevronRight aria-hidden />
                    </Link>;
                })}
        </article>
    );
}
