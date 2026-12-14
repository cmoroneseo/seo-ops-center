import type { ChartEventMarker } from '@/lib/search-events/window';
import { StatusPill } from './StatusPill';

export const GOOGLE_COLOR = '#b45309';
export const TEAM_COLOR = '#475569';
export const ROLLING_PATTERN_ID = 'search-event-rolling';

export function markerColor(marker: ChartEventMarker): string {
    return marker.google ? GOOGLE_COLOR : TEAM_COLOR;
}

/** Striped fill for the stretch of an update that is still rolling out. */
export function RollingPattern() {
    return (
        <defs>
            <pattern id={ROLLING_PATTERN_ID} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="rgba(245,158,11,0.08)" />
                <rect width="3" height="6" fill="rgba(245,158,11,0.24)" />
            </pattern>
        </defs>
    );
}

/** The small circle on top of a marker line: G for Google, ! for a team note. */
export function MarkerFlag({ viewBox, marker, onHover }: {
    viewBox?: { x?: number; y?: number };
    marker: ChartEventMarker;
    onHover: (hover: { id: string; x: number } | null) => void;
}) {
    if (viewBox?.x == null || viewBox.y == null) return null;
    const { x, y } = viewBox as { x: number; y: number };
    const color = markerColor(marker);
    return (
        <g
            style={{ cursor: 'default' }}
            tabIndex={0}
            role="button"
            aria-label={`${marker.title}, ${marker.dates}`}
            onMouseEnter={() => onHover({ id: marker.id, x })}
            onMouseLeave={() => onHover(null)}
            onFocus={() => onHover({ id: marker.id, x })}
            onBlur={() => onHover(null)}
        >
            <circle cx={x} cy={y - 9} r={8} fill="#fff" stroke={color} strokeWidth={1.5} />
            <text x={x} y={y - 5.5} textAnchor="middle" fontSize={9} fontWeight={700} fill={color}>{marker.google ? 'G' : '!'}</text>
        </g>
    );
}

export function MarkerHoverCard({ marker, x, width }: { marker: ChartEventMarker; x: number; width: number }) {
    const left = Math.max(0, Math.min(x - 120, width - 248));
    return (
        <div role="tooltip" className="pointer-events-none absolute top-6 z-10 w-60 rounded-lg bg-zinc-900 px-3 py-2.5 text-xs leading-snug text-zinc-50 shadow-lg" style={{ left }}>
            <div className="font-semibold">{marker.title}</div>
            <div className="mt-1 flex items-center gap-1.5">
                <StatusPill event={marker.event} />
                <span className="text-zinc-300">{marker.dates}</span>
            </div>
        </div>
    );
}

/** One plain-English line per marker, under the chart. */
export function MarkerNotes({ markers }: { markers: ChartEventMarker[] }) {
    if (markers.length === 0) return null;
    return (
        <ul aria-label="Search events on this chart" className="mt-3 space-y-1.5 text-xs text-muted-foreground">
            {markers.map(marker => (
                <li key={marker.id} data-event-id={marker.id} className="flex gap-2">
                    <span
                        className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[9px] font-bold"
                        style={{ borderColor: markerColor(marker), color: markerColor(marker) }}
                        aria-hidden="true"
                    >
                        {marker.google ? 'G' : '!'}
                    </span>
                    <span>{marker.note}</span>
                </li>
            ))}
        </ul>
    );
}
