import { RANGE_PRESET_LABELS, type RangePreset } from './position-tracking-semrush-range';
import type { SemrushPositionCampaign, SemrushPositionRow } from './position-tracking-semrush';

/** Keep every loaded location when All is selected; otherwise one already-fetched location. */
export function locationsForSelection<T extends { campaign: { id: string } }>(
    locations: readonly T[], selectedId: string | null,
): readonly T[] {
    return selectedId ? locations.filter(location => location.campaign.id === selectedId) : locations;
}


export type CheckRange = { currentDate: string; priorDate: string };

export function locationsTriggerLabel(selectedId: string | null, campaigns: readonly SemrushPositionCampaign[]) {
    const selected = campaigns.find(campaign => campaign.id === selectedId);
    if (!selected) return 'All locations';
    const details = [selected.engine, selected.device].flatMap(value =>
        value ? [value.replace(/^./, initial => initial.toUpperCase())] : []).join(' · ');
    return (selected.location ?? selected.title) + (details ? ` (${details})` : '');
}

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const month = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const monthAndYear = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function checkRangeLabel({ priorDate, currentDate }: CheckRange, repeatMonth = false) {
    const start = priorDate.slice(0, 4) === currentDate.slice(0, 4) ? day : fullDay;
    const end = !repeatMonth && priorDate.slice(0, 7) === currentDate.slice(0, 7)
        ? `${Number(currentDate.slice(8))}, ${currentDate.slice(0, 4)}`
        : fullDay.format(new Date(currentDate));
    return `${start.format(new Date(priorDate))} – ${end}`;
}

export function rankingsPrintTitle(clientName: string, priorDate: string, currentDate: string) {
    const end = monthAndYear.format(new Date(currentDate));
    const prefix = `${clientName} – Keyword rankings – `;
    if (priorDate.slice(0, 7) === currentDate.slice(0, 7)) return prefix + end;

    const start = priorDate.slice(0, 4) === currentDate.slice(0, 4) ? month : monthAndYear;
    return `${prefix}${start.format(new Date(priorDate))}–${end}`;
}

export function rangeTriggerLabel(preset: RangePreset, range: CheckRange | null) {
    return RANGE_PRESET_LABELS[preset] + (range ? ` · ${checkRangeLabel(range)}` : '');
}

export function checkDayLabel(date: string) {
    return day.format(new Date(date));
}

export function updatedDateLabel(date: string) {
    return fullDay.format(new Date(date));
}

const printDay = new Intl.DateTimeFormat('en-GB', { month: 'short', day: '2-digit', timeZone: 'UTC' });
const generatedDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'America/Los_Angeles' });

export function columnDate(date: string) {
    return printDay.format(new Date(date));
}

export function reportSubtitle(priorDate: string, currentDate: string) {
    if (priorDate.endsWith('-01') && priorDate.slice(0, 7) === currentDate.slice(0, 7)) {
        return `${month.format(new Date(currentDate))} Keyword Report`;
    }
    return `Keyword Report, ${checkRangeLabel({ priorDate, currentDate }, true)}`;
}

export function generatedLabel(date: Date) {
    return `Generated on ${generatedDate.format(date)}`;
}

export function changeDisplay({ position, priorPosition }: Pick<SemrushPositionRow, 'position' | 'priorPosition'>): {
    text: string; tone: 'up' | 'down' | 'same' | 'muted';
} {
    if (position === null) return priorPosition === null ? { text: '—', tone: 'muted' } : { text: 'Dropped out', tone: 'down' };
    if (priorPosition === null) return { text: 'New', tone: 'up' };
    const delta = priorPosition - position;
    if (delta > 0) return { text: `+${delta}`, tone: 'up' };
    if (delta < 0) return { text: `−${-delta}`, tone: 'down' };
    return { text: '0', tone: 'same' };
}

export function averagePositionTrend(rows: readonly Pick<SemrushPositionRow, 'history'>[]) {
    if (!rows.length) return [];
    const totals = new Map(rows[0].history.map(({ date, position }) => [date, position ?? 100]));
    for (const { history } of rows.slice(1)) {
        const positions = new Map(history.map(({ date, position }) => [date, position ?? 100]));
        for (const [date, total] of totals) {
            const position = positions.get(date);
            if (position === undefined) totals.delete(date);
            else totals.set(date, total + position);
        }
    }
    return [...totals].sort(([a], [b]) => a.localeCompare(b))
        .map(([date, total]) => ({ date, position: Math.round(total * 100 / rows.length) / 100 }));
}
