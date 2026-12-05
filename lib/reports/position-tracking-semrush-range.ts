export type RangePreset = 'last_check' | 'last_month' | 'last_3_months' | 'custom';

export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
    last_check: 'Since last check',
    last_month: 'Last month',
    last_3_months: 'Last 3 months',
    custom: 'Custom',
};

export function snapRange(dates: readonly string[], preset: RangePreset): { currentDate: string; priorDate: string } | null {
    const [currentDate, ...earlier] = [...new Set(dates)].sort().reverse();
    if (!earlier.length || preset === 'custom') return null;
    if (preset === 'last_check') return { currentDate, priorDate: earlier[0] };

    const target = new Date(currentDate);
    const day = target.getUTCDate();
    const months = preset === 'last_month' ? 1 : 3;
    // Day zero of the following month is the last day of the target month.
    target.setUTCMonth(target.getUTCMonth() - months + 1, 0);
    target.setUTCDate(Math.min(day, target.getUTCDate()));

    let priorDate = earlier[0];
    let nearest = Infinity;
    for (const date of earlier) {
        const distance = Math.abs(Date.parse(date) - target.getTime());
        // Dates are newest first, so a later iteration wins an equal-distance tie.
        if (distance <= nearest) {
            nearest = distance;
            priorDate = date;
        }
    }
    return { currentDate, priorDate };
}
