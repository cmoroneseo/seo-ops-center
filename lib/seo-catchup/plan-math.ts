import { isValidIsoDate } from './dates';

export type CatchupPlanStatus = 'catching_up' | 'behind_pace' | 'back_on_track' | 'closed';

export interface CatchupPlanMonth {
    month: string;
    extraHours: number;
}

function cents(hours: number) {
    return Math.round(hours * 100);
}

export function isMonthKey(value: unknown): value is string {
    return typeof value === 'string' && isValidIsoDate(value + '-01');
}

export function addMonths(month: string, delta: number): string {
    const cursor = new Date(month + '-01T00:00:00Z');
    cursor.setUTCMonth(cursor.getUTCMonth() + delta);
    return cursor.toISOString().slice(0, 7);
}

export function monthsInclusive(start: string, end: string): string[] {
    if (!isMonthKey(start) || !isMonthKey(end) || start > end) return [];
    const months: string[] = [];
    for (let month = start; month <= end; month = addMonths(month, 1)) months.push(month);
    return months;
}

export function previousMonth(month: string): string {
    return addMonths(month, -1);
}

/** Even monthly spread. Remainder cents go to the last month so the plan sums to the balance. */
export function spreadCatchupPlan(input: {
    remainingHours: number;
    planStartMonth: string;
    targetMonth: string;
}): { months: CatchupPlanMonth[]; monthlyExtraHours: number } {
    const months = monthsInclusive(input.planStartMonth, input.targetMonth);
    if (!months.length) throw new Error('Choose a target month on or after the plan start.');
    const total = Math.max(0, cents(input.remainingHours));
    const base = Math.floor(total / months.length);
    const remainder = total - base * months.length;
    return {
        monthlyExtraHours: base / 100,
        months: months.map((month, index) => ({
            month,
            extraHours: (base + (index === months.length - 1 ? remainder : 0)) / 100,
        })),
    };
}

export function plannedHoursThrough(plan: readonly CatchupPlanMonth[], throughMonth: string): number {
    return plan.filter(row => row.month <= throughMonth).reduce((sum, row) => sum + cents(row.extraHours), 0) / 100;
}

export function plannedExtraForMonth(plan: readonly CatchupPlanMonth[], month: string): number {
    return plan.find(row => row.month === month)?.extraHours ?? 0;
}

export function recoveredHoursThrough(
    recovery: readonly { month: string; overageHours: number }[],
    throughMonth: string,
): number {
    return recovery.filter(row => row.month <= throughMonth).reduce((sum, row) => sum + cents(row.overageHours), 0) / 100;
}

/**
 * Hours above the normal monthly budget count toward the balance, up to what is
 * still owed. While a plan is open those hours do not count as over budget
 * until they exceed normal hours plus that month's planned extra.
 */
export function allocateCatchupHours(input: {
    loggedHours: number;
    normalHours: number;
    remainingHours: number;
    plannedExtraHours?: number | null;
}) {
    const logged = cents(input.loggedHours);
    const normal = Math.max(0, cents(input.normalHours));
    const remaining = Math.max(0, cents(input.remainingHours));
    const planned = input.plannedExtraHours == null ? remaining : Math.max(0, cents(input.plannedExtraHours));
    const applied = Math.min(remaining, Math.max(0, logged - normal));
    const allowance = Math.min(remaining, planned || remaining);
    const effectiveBudget = (normal + allowance) / 100;
    return {
        appliedHours: applied / 100,
        allowanceHours: allowance / 100,
        effectiveBudgetHours: effectiveBudget,
        overBudgetHours: Math.max(0, logged - normal - allowance) / 100,
        overBudget: logged > normal + allowance,
    };
}

export function catchupPlanStatus(input: {
    remainingHours: number;
    storedStatus: string;
    planStartMonth: string | null;
    targetMonth: string | null;
    plan: readonly CatchupPlanMonth[];
    recovery: readonly { month: string; overageHours: number }[];
    currentMonthPT: string;
}): CatchupPlanStatus {
    if (input.storedStatus === 'closed') return 'closed';
    if (cents(input.remainingHours) <= 0) return 'back_on_track';
    const lastClosed = previousMonth(input.currentMonthPT);
    if (input.targetMonth && lastClosed >= input.targetMonth) return 'behind_pace';
    if (!input.planStartMonth || !input.targetMonth || !input.plan.length) return 'catching_up';
    if (lastClosed < input.planStartMonth) return 'catching_up';
    const through = lastClosed < input.targetMonth ? lastClosed : input.targetMonth;
    const planned = cents(plannedHoursThrough(input.plan, through));
    const recovered = cents(recoveredHoursThrough(input.recovery, through));
    return recovered < planned ? 'behind_pace' : 'catching_up';
}

export function catchupStatusLabel(status: CatchupPlanStatus): string {
    if (status === 'behind_pace') return 'Behind pace';
    if (status === 'back_on_track') return 'Back on track';
    if (status === 'closed') return 'Closed';
    return 'Catching up';
}
