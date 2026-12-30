import { isValidIsoDate } from './dates';

export interface CatchupTimeLog {
    date: string;
    hours: number;
    status: string;
    counts_toward_budget?: boolean | null;
    source?: string;
    import_status?: string | null;
}

export function isClientEligibleForMonthlyCatchup(client: {
    engagement_model: string | null;
    campaign_total_hours?: number | null;
    campaign_start?: string | null;
    campaign_end?: string | null;
}) {
    return client.engagement_model !== 'Campaign'
        || (client.campaign_total_hours == null && !(client.campaign_start && client.campaign_end));
}

// The DB stores hundredths. Keep integer units until the display boundary,
// including the numerator of the weighted average on half-cent ties.
function cents(hours: number) {
    return Math.round(hours * 100);
}

function loggedByMonth(logs: readonly CatchupTimeLog[], start: string) {
    const totals = new Map<string, number>();
    for (const log of logs) {
        if (log.date < start || log.status !== 'logged' || log.counts_toward_budget === false) continue;
        if ((log.source === 'basecamp' || log.import_status != null) && log.import_status !== 'mapped') continue;
        const month = log.date.slice(0, 7);
        totals.set(month, (totals.get(month) ?? 0) + cents(log.hours));
    }
    return totals;
}

function* months(startDate: string, throughMonth: string) {
    const cursor = new Date(startDate.slice(0, 7) + '-01T00:00:00Z');
    while (cursor.toISOString().slice(0, 7) <= throughMonth) {
        const month = cursor.toISOString().slice(0, 7);
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
        const end = new Date(cursor.getTime() - 86400000);
        yield { month, days: end.getUTCDate(), lastDay: end.toISOString().slice(0, 10) };
        if (month === throughMonth) break;
    }
}

export function computeCatchupOpeningBalance(input: {
    effectiveDate: string;
    prevHours: number;
    newHours: number;
    currentMonthPT: string;
    timeLogs: readonly CatchupTimeLog[];
    proration?: 'daily' | 'full_month';
}) {
    const { effectiveDate, prevHours, newHours, currentMonthPT, timeLogs, proration = 'daily' } = input;
    if (!isValidIsoDate(effectiveDate) || !isValidIsoDate(currentMonthPT + '-01')
        || effectiveDate.slice(0, 7) >= currentMonthPT) throw new Error('A closed month is required.');
    const logged = loggedByMonth(timeLogs, effectiveDate);
    let promisedTotal = 0;
    let loggedTotal = 0;
    let periodEnd = '';
    const breakdown = [];
    for (const { month, days, lastDay } of months(effectiveDate, currentMonthPT)) {
        if (month === currentMonthPT) break;
        const before = proration === 'daily' && month === effectiveDate.slice(0, 7) ? Number(effectiveDate.slice(8)) - 1 : 0;
        const promised = Math.round((cents(prevHours) * before + cents(newHours) * (days - before)) / days);
        const hours = logged.get(month) ?? 0;
        promisedTotal += promised;
        loggedTotal += hours;
        periodEnd = lastDay;
        breakdown.push({
            month, promisedHours: promised / 100, loggedHours: hours / 100,
            shortfallHours: (promised - hours) / 100, prorated: before > 0,
        });
    }
    return {
        periodStart: effectiveDate, periodEnd, openingHours: Math.max(0, promisedTotal - loggedTotal) / 100,
        totalPromisedHours: promisedTotal / 100, totalLoggedHours: loggedTotal / 100, breakdown,
        ruleSnapshot: {
            effectiveDate, prevHours, newHours, proration, includesOriginalShortfall: true,
            loggedTimeSource: 'seo_ops_budget', basecampOnly: 'manual_adjustment',
        },
    };
}

export function computeCatchupOverageRecovery(input: {
    periodEnd: string;
    currentMonthPT: string;
    normalHours: number | ((month: string) => number);
    timeLogs: readonly CatchupTimeLog[];
}) {
    const { periodEnd, currentMonthPT, normalHours, timeLogs } = input;
    if (!isValidIsoDate(periodEnd) || !isValidIsoDate(currentMonthPT + '-01')) throw new Error('Invalid recovery period.');
    const logged = loggedByMonth(timeLogs, periodEnd);
    let total = 0;
    const breakdown = [];
    for (const { month } of months(periodEnd, currentMonthPT)) {
        // Section 10 default 8: the open month stays out of the balance until it closes.
        if (month === periodEnd.slice(0, 7) || month === currentMonthPT) continue;
        const normal = cents(typeof normalHours === 'number' ? normalHours : normalHours(month));
        const hours = logged.get(month) ?? 0;
        const overage = Math.max(0, hours - normal);
        total += overage;
        breakdown.push({ month, normalHours: normal / 100, loggedHours: hours / 100, overageHours: overage / 100 });
    }
    return { breakdown, recoveredOverageHours: total / 100 };
}

export function computeCatchupRemainingBalance(input: {
    openingHours: number;
    adjustments: readonly number[];
    recoveredOverageHours: number;
}) {
    const adjustments = input.adjustments.reduce((sum, value) => sum + cents(value), 0);
    const owed = Math.max(0, cents(input.openingHours) + adjustments);
    const recovered = Math.min(owed, Math.max(0, cents(input.recoveredOverageHours)));
    return {
        openingHours: input.openingHours, adjustmentTotalHours: adjustments / 100,
        recoveredOverageHours: recovered / 100, remainingHours: (owed - recovered) / 100,
    };
}
