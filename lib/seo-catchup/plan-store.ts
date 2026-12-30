import { createAdminClient } from '@/lib/supabase/admin';
import type { CatchupLedger, Staff } from './ledger';
import { previousMonth } from './plan-math';

type OpenBalance = CatchupLedger['balances'][number];

export async function writePlan(input: {
    staff: Staff;
    balanceId: string;
    action: 'set_plan' | 'extend_plan' | 'close';
    planStartMonth: string | null;
    targetMonth: string | null;
    reason: string | null;
}) {
    const { data, error } = await createAdminClient().rpc('update_seo_catchup_plan', {
        p_org: input.staff.organizationId, p_client: input.staff.clientId, p_actor: input.staff.userId,
        p_actor_name: input.staff.actorName, p_balance: input.balanceId, p_action: input.action,
        p_plan_start: input.planStartMonth, p_target: input.targetMonth, p_reason: input.reason,
    });
    if (error) {
        if (error.code === '42501') return Response.json({ error: error.message }, { status: 403 });
        if (error.code === 'PT404') return Response.json({ error: error.message }, { status: 404 });
        if (error.code === '22023') return Response.json({ error: error.message }, { status: 400 });
        throw error;
    }
    return Response.json({ balanceId: data });
}

async function owners(organizationId: string) {
    const { data, error } = await createAdminClient().from('organization_members')
        .select('user_id').eq('organization_id', organizationId).eq('role', 'owner');
    if (error) throw error;
    return (data ?? []).map(row => row.user_id as string);
}

async function notify(organizationId: string, userIds: string[], row: {
    type: 'catchup_behind_pace' | 'catchup_back_on_track';
    title: string; body: string; clientId: string; balanceId: string;
}) {
    if (!userIds.length) return;
    const { error } = await createAdminClient().from('notifications').insert(userIds.map(userId => ({
        organization_id: organizationId, user_id: userId, type: row.type, title: row.title, body: row.body,
        entity_type: 'catchup_balance', entity_id: row.balanceId, client_id: row.clientId,
    })));
    if (error) throw error;
}

export async function syncCatchupNotices(staff: Staff, ledger: CatchupLedger, today: string, clientName: string) {
    const open = ledger.balances.find(balance => balance.status !== 'closed');
    if (!open) return;
    const admin = createAdminClient();
    const lastClosed = previousMonth(today.slice(0, 7));
    if (open.status === 'behind_pace' && open.behindPaceWarnedMonth !== lastClosed) {
        await notify(staff.organizationId, await owners(staff.organizationId), {
            type: 'catchup_behind_pace',
            title: `${clientName} is behind catch-up pace`,
            body: `A closed month recovered less than the catch-up plan. ${open.remainingHours}h remain.`,
            clientId: staff.clientId, balanceId: open.id,
        });
        await admin.from('seo_catchup_balances').update({
            status: 'behind_pace', behind_pace_warned_month: lastClosed, updated_at: new Date().toISOString(),
        }).eq('id', open.id).eq('organization_id', staff.organizationId);
    } else if (open.status !== open.storedStatus && ['catching_up', 'behind_pace', 'back_on_track'].includes(open.status)) {
        await admin.rpc('update_seo_catchup_plan', {
            p_org: staff.organizationId, p_client: staff.clientId, p_actor: staff.userId,
            p_actor_name: staff.actorName, p_balance: open.id,
            p_action: open.status === 'behind_pace' ? 'mark_behind_pace'
                : open.status === 'back_on_track' ? 'mark_back_on_track' : 'mark_catching_up',
            p_plan_start: null, p_target: null, p_reason: null,
        });
    }
    if (open.status === 'back_on_track' && !open.backOnTrackNotifiedAt) {
        await notify(staff.organizationId, await owners(staff.organizationId), {
            type: 'catchup_back_on_track',
            title: `${clientName} is back on track`,
            body: 'The SEO catch-up balance reached 0 hours.',
            clientId: staff.clientId, balanceId: open.id,
        });
        await admin.from('seo_catchup_balances').update({
            status: 'back_on_track', back_on_track_notified_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }).eq('id', open.id).eq('organization_id', staff.organizationId);
        await admin.from('client_activity_log').insert({
            organization_id: staff.organizationId, client_id: staff.clientId, actor_id: staff.userId,
            actor_name: staff.actorName, event_type: 'catchup.back_on_track',
            metadata: { balanceId: open.id },
        });
    }
}

export function openCatchupBalance(ledger: CatchupLedger): OpenBalance | undefined {
    return ledger.balances.find(balance => balance.status !== 'closed');
}
