export type RangePreset = 'last_check' | 'last_month' | 'last_3_months' | 'custom';

export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
    last_check: 'Since last check',
    last_month: 'Last month',
    last_3_months: 'Last 3 months',
    custom: 'Custom',
};

function nearestCheck(dates: readonly string[], target: Date) {
    let bestIndex = 0;
    let nearest = Infinity;
    for (const [index, date] of dates.entries()) {
        const distance = Math.abs(Date.parse(date) - target.getTime());
        // Dates are oldest first, so the first check at this distance wins.
        if (distance < nearest) {
            nearest = distance;
            bestIndex = index;
        }
    }
    return bestIndex;
}

export function snapRange(dates: readonly string[], preset: RangePreset, today: string): { currentDate: string; priorDate: string } | null {
    const sorted = [...new Set(dates)].sort();
    if (sorted.length < 2 || preset === 'custom') return null;
    if (preset === 'last_check') return { currentDate: sorted[sorted.length - 1], priorDate: sorted[sorted.length - 2] };

    const end = new Date(today);
    const start = new Date(today);
    const month = end.getUTCMonth();
    end.setUTCMonth(month, 0);
    start.setUTCMonth(month - (preset === 'last_month' ? 1 : 3), 1);

    const current = nearestCheck(sorted, end);
    const prior = Math.min(nearestCheck(sorted, start), current - 1);
    return prior < 0 ? null : { currentDate: sorted[current], priorDate: sorted[prior] };
}
