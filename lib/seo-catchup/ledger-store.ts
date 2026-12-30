import { createAdminClient } from '@/lib/supabase/admin';
import { rowToEntry } from '@/lib/supabase/change-log';
import type { LedgerData, LedgerWrite, Staff } from './ledger';

// Never approve a partial history when a client's logs exceed the API page limit.
async function pages<T>(read: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
    const rows: T[] = [];
    const size = 500;
    for (;;) {
        const { data, error } = await read(rows.length, rows.length + size - 1);
        if (error || !data) throw error ?? new Error('Missing ledger rows');
        rows.push(...data);
        if (data.length < size) return rows;
    }
}

export async function loadLedger({ clientId, organizationId }: Staff, today: string): Promise<LedgerData> {
    const admin = createAdminClient();
    const scope = { organization_id: organizationId, client_id: clientId };
    const [client, changes, balances, adjustments, timeLogs] = await Promise.all([
        admin.from('clients').select('engagement_model, campaign_total_hours, campaign_start, campaign_end, seo_hours')
            .eq('organization_id', organizationId).eq('id', clientId).single(),
        pages((start, end) => admin.from('client_change_log')
            .select('id, client_id, date_of_change, prev_seo_hours, new_seo_hours, effective_date, status, approval_url')
            .match(scope).eq('status', 'applied').order('id').range(start, end)),
        pages((start, end) => admin.from('seo_catchup_balances')
            .select('id, change_log_id, period_start, period_end, opening_hours, rule_snapshot, status, closed_at, closed_reason, target_month, plan_start_month, back_on_track_notified_at, behind_pace_warned_month')
            .match(scope).eq('unit', 'hours').order('created_at', { ascending: false }).order('id').range(start, end)),
        pages((start, end) => admin.from('seo_catchup_adjustments')
            .select('id, balance_id, hours_delta, reason, adjustment_month, created_at, created_by')
            .match(scope).order('created_at', { ascending: false }).order('id').range(start, end)),
        pages((start, end) => admin.from('time_logs').select('date, hours, status, counts_toward_budget, source, import_status')
            .match(scope).eq('status', 'logged').eq('import_status', 'mapped').lte('date', today)
            .order('date').order('id').range(start, end)),
    ]);
    if (client.error) throw client.error;
    return {
        client: client.data, changes: changes.map(rowToEntry), timeLogs,
        balances: balances.map(row => ({
            id: row.id, changeLogId: row.change_log_id, periodStart: row.period_start, periodEnd: row.period_end,
            openingHours: row.opening_hours, status: row.status, closedAt: row.closed_at,
            closedReason: row.closed_reason, targetMonth: row.target_month, planStartMonth: row.plan_start_month,
            backOnTrackNotifiedAt: row.back_on_track_notified_at, behindPaceWarnedMonth: row.behind_pace_warned_month,
            breakdown: row.rule_snapshot?.breakdown ?? [],
        })),
        adjustments: adjustments.map(row => ({
            id: row.id, balanceId: row.balance_id, hoursDelta: row.hours_delta, reason: row.reason,
            adjustmentMonth: row.adjustment_month, createdAt: row.created_at, createdBy: row.created_by,
        })),
    };
}

export async function writeLedger({ staff, balanceId, opening, adjustment }: LedgerWrite) {
    const { data, error } = await createAdminClient().rpc('record_seo_catchup', {
        p_org: staff.organizationId, p_client: staff.clientId, p_actor: staff.userId,
        p_actor_name: staff.actorName, p_balance: balanceId, p_opening: opening, p_adjustment: adjustment,
    });
    if (error) {
        if (error.code === '23505') return Response.json({ error: 'An open balance already exists.' }, { status: 409 });
        if (error.code === '42501') return Response.json({ error: error.message }, { status: 403 });
        if (error.code === 'PT409' || error.code === 'PT404') {
            return Response.json({ error: error.message }, { status: error.code === 'PT409' ? 409 : 404 });
        }
        throw error;
    }
    return Response.json({ balanceId: data }, { status: 201 });
}
