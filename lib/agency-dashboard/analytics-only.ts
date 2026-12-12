import { attachGa4Dashboard, type Ga4AttachInput, type Ga4CardView } from './ga4';
import { bucketSpine, formatSpan, type DashboardWindow } from './range';

// Keep Analytics-only clients separate from Search Console totals and denominators.
export function analyticsOnly(
    activeIds: string[],
    searchIds: string[],
    window: DashboardWindow,
    input: Ga4AttachInput,
) {
    const search = new Set(searchIds);
    const linked = new Set(input.links?.map((row) => row.clientId));
    const ids = activeIds.filter((id) => linked.has(id) && !search.has(id));
    if (!ids.length) return;
    const buckets = bucketSpine(window.current.start, window.current.end, window.bucket);
    const cards: Array<{ clientId: string; ga4?: Ga4CardView }> = ids.map((clientId) => ({ clientId }));
    return {
        ...attachGa4Dashboard({ buckets, cards }, input),
        currentLabel: formatSpan(window.current),
        previousLabel: formatSpan(window.previous),
    };
}
