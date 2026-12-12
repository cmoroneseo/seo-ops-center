export const panels = {
    'Search Console': 'search-console',
    Analytics: 'analytics',
    Integrations: 'integrations',
} as const;

type Panel = keyof typeof panels;
type View = { days: 7 | 28; panel: Panel };

export function pilotView(query: Pick<URLSearchParams, 'getAll'>): View {
    const ranges = query.getAll('range');
    const selected = query.getAll('panel');
    const panel = (Object.keys(panels) as Panel[]).find(
        (name) => selected.length === 1 && panels[name] === selected[0],
    );
    return { days: ranges.length === 1 && ranges[0] === '7' ? 7 : 28, panel: panel ?? 'Search Console' };
}

export function pilotHref(client: string, { days, panel }: View) {
    return '/experience?' + new URLSearchParams({ client, range: String(days), panel: panels[panel] });
}
