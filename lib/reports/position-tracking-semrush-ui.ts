import { RANGE_PRESET_LABELS, type RangePreset } from './position-tracking-semrush-range';
import type { SemrushPositionCampaign, SemrushPositionRow } from './position-tracking-semrush';

export type CheckRange = { currentDate: string; priorDate: string };

export function locationsTriggerLabel(selectedIds: readonly string[], campaigns: readonly SemrushPositionCampaign[]) {
    const selected = campaigns.filter(campaign => selectedIds.includes(campaign.id));
    if (!selected.length) return 'Choose locations';
    if (selected.length === campaigns.length) return 'All locations';
    if (selected.length === 1) return selected[0].location ?? selected[0].title;
    return `${selected.length} of ${campaigns.length} locations`;
}

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function checkRangeLabel({ priorDate, currentDate }: CheckRange) {
    const formatter = priorDate.slice(0, 4) === currentDate.slice(0, 4) ? day : fullDay;
    return `${formatter.format(new Date(priorDate))} – ${fullDay.format(new Date(currentDate))}`;
}

export function rangeTriggerLabel(preset: RangePreset, range: CheckRange | null) {
    return RANGE_PRESET_LABELS[preset] + (range ? ` · ${checkRangeLabel(range)}` : '');
}

export function changeKind({ position, priorPosition }: Pick<SemrushPositionRow, 'position' | 'priorPosition'>): 'up' | 'down' | 'same' | 'new' | 'lost' | 'none' {
    if (position == null) return priorPosition == null ? 'none' : 'lost';
    if (priorPosition == null) return 'new';
    if (position < priorPosition) return 'up';
    return position > priorPosition ? 'down' : 'same';
}
