import type { DayPoint, Kpi } from './types';
import { baselineWindow, afterWindow } from './time';
import { eachDate } from '@/lib/search-reporting/range';

export function evidence(liveOn: string, through: string, kpi: Kpi, search: readonly DayPoint[], analytics: readonly DayPoint[], verifiedZeroDays: readonly string[] = []) {
    const before = baselineWindow(liveOn);
    const after = afterWindow(liveOn, 28);
    const dates = [...eachDate(before.start, before.end), ...eachDate(after.start, after.end)];
    function values(days: readonly DayPoint[], metric: 'clicks' | 'impressions' | 'keyEvents') {
        const index = new Map(days.map(day => [day.date, day]));
        return dates.map(date => {
            const day = index.get(date);
            const n = day?.[metric];
            return date <= through && !day?.preliminary && n != null && Number.isFinite(n) ? n : null;
        });
    }
    const events = values(analytics, 'keyEvents');
    const reconciled: string[] = [];
    dates.forEach((date, i) => {
        if (date <= through && verifiedZeroDays.includes(date) && events[i] == null) {
            events[i] = 0;
            reconciled.push(date);
        }
    });
    const summarize = (rows: (number | null)[]) => {
        const saved = rows.filter(n => n != null);
        return { days: saved.length, total: saved.length === 28 ? saved.reduce((a,b) => a+b, 0) : null };
    };
    const interval = kpi === 'clicks' || kpi === 'impressions'
        ? weeklyInterval(values(search, kpi)) : null;
    return { reconciled, before: summarize(events.slice(0,28)), after: summarize(events.slice(28)), interval };
}

// Four non-overlapping weekly daily averages per period. Use the conservative
// lower bound of 3 Welch degrees of freedom for two samples of size four.
function weeklyInterval(rows: (number | null)[]) {
    const counts = rows.filter(n => n != null);
    if (counts.length !== 56) return null;
    function stats(start: number) {
        const weeks = [0,7,14,21].map(i =>
            counts.slice(start+i, start+i+7).reduce((a,b) => a+b, 0) / 7);
        const mean = weeks.reduce((a,b) => a+b, 0) / 4;
        const variance = weeks.reduce((s,x) => s+(x-mean)**2, 0) / 3;
        return { mean, variance };
    }
    const a = stats(0), b = stats(28);
    const margin = 3.182446 * Math.sqrt((a.variance+b.variance)/4);
    if (!margin || !a.mean || !b.mean) return null;
    return { low: b.mean-a.mean-margin, high: b.mean-a.mean+margin };
}
