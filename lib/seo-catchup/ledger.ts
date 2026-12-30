import { isUuid } from '@/lib/reports/access';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { seoHoursFromChangeLog, type ClientChangeLogEntry } from '@/lib/supabase/change-log';
import { loadLedger, writeLedger } from './ledger-store';
import { syncCatchupNotices, writePlan } from './plan-store';
import { getTodayPT, isValidIsoDate } from './dates';
import { isSeoCatchupEnabledForClient } from './feature-flag';
import {
    computeCatchupOpeningBalance, computeCatchupOverageRecovery, computeCatchupRemainingBalance,
    isClientEligibleForMonthlyCatchup, type CatchupTimeLog,
} from './balance-math';
import {
    allocateCatchupHours, catchupPlanStatus, catchupStatusLabel, isMonthKey,
    addMonths, plannedExtraForMonth, spreadCatchupPlan,
} from './plan-math';

export type Staff = Extract<Awaited<ReturnType<typeof requireClientOrgMember>>, { ok: true }>;
type Opening = ReturnType<typeof computeCatchupOpeningBalance>;
type Adjustment = { hoursDelta: number; reason: string; adjustmentMonth: string | null };
type Balance = Pick<Opening, 'periodStart' | 'periodEnd' | 'openingHours' | 'breakdown'> & {
    id: string; changeLogId: string | null; status: string; closedAt?: string | null;
    targetMonth?: string | null; planStartMonth?: string | null; closedReason?: string | null;
    backOnTrackNotifiedAt?: string | null; behindPaceWarnedMonth?: string | null;
};

export interface LedgerData {
    client: Parameters<typeof isClientEligibleForMonthlyCatchup>[0] & { seo_hours: number | null };
    changes: ClientChangeLogEntry[];
    timeLogs: CatchupTimeLog[];
    balances: Balance[];
    adjustments: (Adjustment & { id: string; balanceId: string; createdAt: string; createdBy: string | null })[];
}

export interface LedgerWrite {
    staff: Staff;
    balanceId: string | null;
    opening: (Pick<Opening, 'periodStart' | 'periodEnd' | 'openingHours'> & {
        changeLogId: string;
        ruleSnapshot: Opening['ruleSnapshot'] & Pick<Opening, 'breakdown'>;
    }) | null;
    adjustment: Adjustment | null;
}

function latestIncrease(changes: ClientChangeLogEntry[], currentMonthPT: string) {
    return changes.filter(c => c.status === 'applied' && c.effectiveDate && c.effectiveDate.slice(0, 7) < currentMonthPT
        && c.effectiveDate < getTodayPT(new Date(c.dateOfChange)) && (c.newSeoHours ?? 0) > (c.prevSeoHours ?? 0))
        .sort((a, b) => b.dateOfChange.localeCompare(a.dateOfChange))[0];
}

export function projectLedger(data: LedgerData, today: string) {
    const { client, changes, timeLogs, adjustments } = data;
    const currentMonthPT = today.slice(0, 7);
    const eligible = isClientEligibleForMonthlyCatchup(client);
    const source = eligible && latestIncrease(changes, currentMonthPT);
    const preview = source && !data.balances.some(b => b.changeLogId === source.id || b.status !== 'closed') ? {
        changeLogId: source.id,
        ...computeCatchupOpeningBalance({
            effectiveDate: source.effectiveDate!, prevHours: source.prevSeoHours ?? 0,
            newHours: source.newSeoHours!, currentMonthPT, timeLogs,
        }),
    } : null;
    const adjustmentsByBalanceId: Record<string, LedgerData['adjustments']> = {};
    for (const row of adjustments) (adjustmentsByBalanceId[row.balanceId] ??= []).push(row);
    const balances = data.balances.map(balance => {
        const through = balance.closedAt ? getTodayPT(new Date(balance.closedAt)) : today;
        const recovery = computeCatchupOverageRecovery({
            periodEnd: balance.periodEnd, currentMonthPT: through.slice(0, 7),
            timeLogs: timeLogs.filter(log => log.date <= through),
            normalHours: month => seoHoursFromChangeLog(changes, month, client.seo_hours ?? 0),
        });
        const remaining = computeCatchupRemainingBalance({
            openingHours: balance.openingHours, recoveredOverageHours: recovery.recoveredOverageHours,
            adjustments: (adjustmentsByBalanceId[balance.id] ?? []).map(a => a.hoursDelta),
        });
        const recoveredDuringPlan = balance.planStartMonth
            ? recovery.breakdown.filter(row => row.month >= balance.planStartMonth!).reduce((sum, row) => sum + row.overageHours, 0)
            : 0;
        const plan = balance.planStartMonth && balance.targetMonth
            ? spreadCatchupPlan({
                remainingHours: remaining.remainingHours + recoveredDuringPlan,
                planStartMonth: balance.planStartMonth, targetMonth: balance.targetMonth,
            }).months
            : [];
        const status = catchupPlanStatus({
            remainingHours: remaining.remainingHours, storedStatus: balance.status,
            planStartMonth: balance.planStartMonth ?? null, targetMonth: balance.targetMonth ?? null,
            plan, recovery: recovery.breakdown, currentMonthPT: through.slice(0, 7),
        });
        const monthLogged = timeLogs.filter(log => log.date.slice(0, 7) === currentMonthPT
            && log.status === 'logged' && log.counts_toward_budget !== false
            && !((log.source === 'basecamp' || log.import_status != null) && log.import_status !== 'mapped'))
            .reduce((sum, log) => sum + log.hours, 0);
        const allocation = status === 'closed' || remaining.remainingHours <= 0 ? null : allocateCatchupHours({
            loggedHours: monthLogged,
            normalHours: seoHoursFromChangeLog(changes, currentMonthPT, client.seo_hours ?? 0),
            remainingHours: remaining.remainingHours,
            plannedExtraHours: plan.length ? plannedExtraForMonth(plan, currentMonthPT) : null,
        });
        return {
            ...balance, ...remaining, storedStatus: balance.status, status, statusLabel: catchupStatusLabel(status),
            plan, recovery: recovery.breakdown, allocation,
            progress: remaining.openingHours + remaining.adjustmentTotalHours > 0
                ? remaining.recoveredOverageHours / (remaining.openingHours + remaining.adjustmentTotalHours) : 1,
        };
    });
    return {
        enabled: true, eligible, balances, adjustmentsByBalanceId, preview,
        ineligibleReason: eligible ? undefined : 'Campaigns with a total budget or a fixed date range do not use monthly catch-up.',
        scopeChanges: changes,
    };
}

export type CatchupLedger = ReturnType<typeof projectLedger>;

function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseAdjustment(value: unknown): Adjustment | null {
    if (!object(value)) return null;
    const { hoursDelta, reason, adjustmentMonth = null } = value;
    if (typeof hoursDelta !== 'number' || !Number.isFinite(hoursDelta) || hoursDelta === 0
        || Math.abs(hoursDelta) >= 1_000_000 || Math.round(hoursDelta * 100) / 100 !== hoursDelta
        || typeof reason !== 'string' || !reason.trim()
        || (adjustmentMonth !== null && (typeof adjustmentMonth !== 'string' || !isValidIsoDate(adjustmentMonth + '-01')))) return null;
    return { hoursDelta, reason: reason.trim(), adjustmentMonth };
}

function fail(error: string, status = 400) {
    return Response.json({ error }, { status });
}

const dependencies = {
    authorize: requireClientOrgMember, enabled: isSeoCatchupEnabledForClient, today: getTodayPT,
    load: loadLedger, write: writeLedger, writePlan, sync: syncCatchupNotices,
};

export async function handleCatchup(request: Request, clientId: string, balanceId?: string, deps = dependencies) {
    if (!isUuid(clientId) || (balanceId !== undefined && !isUuid(balanceId))) return fail('Invalid client or balance ID.');
    const staff = await deps.authorize(clientId);
    if (!staff.ok) return fail(staff.error, staff.status);
    if (!['owner', 'admin', 'member', 'viewer'].includes(staff.role) || !deps.enabled(clientId)) return fail('Catch-up is unavailable.', 403);
    const reading = request.method === 'GET';
    if (!reading && staff.role === 'viewer') return fail('Catch-up is unavailable.', 403);
    if (!reading && !balanceId && staff.role !== 'owner') return fail('Only an owner can approve a balance.', 403);
    const body: unknown = reading ? {} : await request.json().catch(() => null);
    if (!object(body)) return fail('Expected a JSON object.');
    if (body.organizationId !== undefined && body.organizationId !== staff.organizationId) return fail('Wrong organization.', 403);
    if (body.changeLogId !== undefined && !isUuid(body.changeLogId)) return fail('Invalid change log ID.');
    const planning = request.method === 'PATCH';
    const raw = planning ? null : balanceId ? body : body.initialAdjustment;
    const adjustment = parseAdjustment(raw);
    if (!planning && (balanceId || raw != null) && !adjustment) return fail('Enter non-zero hours with up to two decimals, a reason and an optional month (YYYY-MM).');

    try {
        const today = deps.today();
        const data = await deps.load(staff, today);
        if (reading) {
            const ledger = projectLedger(data, today);
            if (deps.sync && staff.role !== 'viewer') {
                try { await deps.sync(staff, ledger, today, 'This client'); } catch (error) {
                    console.error('Catch-up notice sync failed', error);
                }
            }
            return Response.json(ledger, { headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (balanceId && request.method === 'PATCH') {
            if (!deps.writePlan) return fail('Catch-up plans are unavailable.', 503);
            if (!data.balances.some(b => b.id === balanceId && b.status !== 'closed')) return fail('Open balance not found.', 404);
            const action = body.action;
            if (action !== 'set_plan' && action !== 'extend_plan' && action !== 'close') return fail('Choose set plan, extend plan, or close.');
            if (action === 'close') {
                if (typeof body.reason !== 'string' || !body.reason.trim()) return fail('A close reason is required.');
                return await deps.writePlan({ staff, balanceId, action, planStartMonth: null, targetMonth: null, reason: body.reason.trim() });
            }
            const currentMonth = today.slice(0, 7);
            const start = body.planStartMonth === 'this' ? currentMonth
                : body.planStartMonth === 'next' || body.planStartMonth == null ? addMonths(currentMonth, 1)
                : body.planStartMonth;
            if (!isMonthKey(start) || !isMonthKey(body.targetMonth) || body.targetMonth < start) {
                return fail('Choose a plan start and a target month on or after it.');
            }
            return await deps.writePlan({
                staff, balanceId, action, planStartMonth: start, targetMonth: body.targetMonth, reason: null,
            });
        }
        if (balanceId) {
            if (!data.balances.some(b => b.id === balanceId && b.status !== 'closed')) return fail('Open balance not found.', 404);
            return await deps.write({ staff, balanceId, opening: null, adjustment });
        }
        const { eligible, ineligibleReason, preview } = projectLedger(data, today);
        if (!eligible) return fail(ineligibleReason!);
        if (!preview) return fail('No unapproved backdated increase is available.', 409);
        for (const key of ['changeLogId', 'openingHours', 'periodStart', 'periodEnd'] as const) {
            if (body[key] !== undefined && body[key] !== preview[key]) return fail('The preview changed. Refresh before approving.', 409);
        }
        const { changeLogId, periodStart, periodEnd, openingHours, ruleSnapshot, breakdown } = preview;
        return await deps.write({
            staff, balanceId: null, adjustment,
            opening: { changeLogId, periodStart, periodEnd, openingHours, ruleSnapshot: { ...ruleSnapshot, breakdown } },
        });
    } catch (error) {
        console.error('Catch-up ledger request failed', error);
        return fail('Could not confirm catch-up hours. Refresh before retrying.', 500);
    }
}
