import { roundHours } from '@/lib/hour-format';
import { requireOrganizationMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { seoHoursFromChangeLog } from '@/lib/supabase/change-log';
import { isSeoCatchupEnabled, isSeoCatchupEnabledForClient } from './feature-flag';
import { loadLedger } from './ledger-store';
import { getTodayPT } from './dates';
import { projectLedger, type Staff } from './ledger';

export async function handleCatchupStatus(request: Request) {
    const url = new URL(request.url);
    const organizationId = url.searchParams.get('organizationId') ?? '';
    const staff = await requireOrganizationMember(organizationId);
    if (!staff.ok) return Response.json({ error: staff.error }, { status: staff.status });
    if (!['owner', 'admin', 'member', 'viewer'].includes(staff.role) || !isSeoCatchupEnabled()) {
        return Response.json({ error: 'Catch-up is unavailable.' }, { status: 403 });
    }
    const today = getTodayPT();
    const admin = createAdminClient();
    const { data, error } = await admin.from('seo_catchup_balances')
        .select('client_id').eq('organization_id', organizationId).eq('unit', 'hours').neq('status', 'closed');
    if (error) return Response.json({ error: 'Could not load catch-up status.' }, { status: 500 });
    const month = today.slice(0, 7);
    const clients: Record<string, {
        status: string; statusLabel: string; remainingHours: number; progress: number;
        targetMonth: string | null; allowanceHours: number;
        loggedHours: number; normalHours: number; budgetHours: number;
        overBudget: boolean; withinAllowance: boolean; overBudgetHours: number;
    }> = {};
    for (const row of data ?? []) {
        if (!isSeoCatchupEnabledForClient(row.client_id)) continue;
        const scoped = {
            ok: true as const, role: staff.role, clientId: row.client_id, organizationId,
            userId: staff.userId, actorName: staff.actorName,
        } satisfies Staff;
        const ledger = await loadLedger(scoped, today);
        const open = projectLedger(ledger, today).balances.find(balance => balance.status !== 'closed');
        if (!open) continue;
        const loggedHours = roundHours(ledger.timeLogs
            .filter(log => log.date.slice(0, 7) === month && log.status === 'logged' && log.counts_toward_budget !== false
                && !((log.source === 'basecamp' || log.import_status != null) && log.import_status !== 'mapped'))
            .reduce((sum, log) => sum + log.hours, 0));
        const normalHours = roundHours(seoHoursFromChangeLog(ledger.changes, month, ledger.client.seo_hours ?? 0));
        const allowanceHours = roundHours(open.allocation?.allowanceHours ?? 0);
        const budgetHours = roundHours(normalHours + allowanceHours);
        const overBudgetHours = roundHours(Math.max(0, loggedHours - budgetHours));
        clients[row.client_id] = {
            status: open.status, statusLabel: open.statusLabel, remainingHours: open.remainingHours,
            progress: open.progress, targetMonth: open.targetMonth ?? null, allowanceHours,
            loggedHours, normalHours, budgetHours, overBudgetHours,
            overBudget: loggedHours > budgetHours,
            withinAllowance: allowanceHours > 0 && loggedHours > normalHours && loggedHours <= budgetHours,
        };
    }
    return Response.json({ clients }, { headers: { 'Cache-Control': 'private, no-store' } });
}
