'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Timeline } from '@/lib/deliverables-timeline/types';

type TimelineState =
    | { status: 'loading' | 'hidden' | 'error'; timeline?: never }
    | { status: 'ready'; timeline: Timeline };

const hidden: TimelineState = { status: 'hidden' };
const loading: TimelineState = { status: 'loading' };
const TimelineContext = createContext<{
    clientId: string | null;
    state: TimelineState;
    refresh: () => void;
} | null>(null);

export function TimelineProvider({ clientId, organizationId, children }: {
    clientId: string | null;
    organizationId: string | null;
    children: ReactNode;
}) {
    const [revision, setRevision] = useState(0);
    const url = clientId && organizationId
        ? `/api/clients/${encodeURIComponent(clientId)}/deliverables-timeline?organizationId=${encodeURIComponent(organizationId)}`
        : null;
    const [result, setResult] = useState<{ url: string; revision: number; state: TimelineState } | null>(null);
    useEffect(() => {
        if (!url) return;
        const abort = new AbortController();
        async function load(requestUrl: string) {
            try {
                const response = await fetch(requestUrl, { cache: 'no-store', signal: abort.signal });
                if (!response.ok) throw new Error('Timeline unavailable');
                const { timeline }: { timeline: Timeline | null } = await response.json();
                if (!abort.signal.aborted) setResult({
                    url: requestUrl, revision, state: timeline ? { status: 'ready', timeline } : hidden,
                });
            } catch {
                if (!abort.signal.aborted) setResult({ url: requestUrl, revision, state: { status: 'error' } });
            }
        }
        void load(url);
        return () => abort.abort();
    }, [url, revision]);

    const state = !url ? hidden : result?.url === url && result.revision === revision ? result.state : loading;
    return <TimelineContext.Provider value={{ clientId, state, refresh: () => setRevision(value => value + 1) }}>
        {children}
    </TimelineContext.Provider>;
}

export function useDeliverablesTimeline(clientId: string | null | undefined) {
    const context = useContext(TimelineContext);
    return context && context.clientId === clientId ? context : { clientId: null, state: hidden, refresh: undefined };
}
