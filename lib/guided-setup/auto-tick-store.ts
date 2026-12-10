import { randomUUID } from 'node:crypto';
import type { createAdminClient } from '../supabase/admin';
import type { MarketingPlanItemStatus } from '../types';
import type { GuidedSetupScope } from './handlers';

export const AUTO_TICK_EVENT = 'setup.plan_item_auto_ticked';
export const AUTO_TICK_UNDO_EVENT = 'setup.plan_item_auto_tick_undone';

export type AutoTickAdmin = ReturnType<typeof createAdminClient>;
export type AutoTickItemRow = {
    id: string;
    title: string;
    template_key: string | null;
    task_id: string | null;
    status: MarketingPlanItemStatus;
    updated_at: string;
};

const PAGE_SIZE = 500;

export async function readAutoTickPages<T>(
    readPage: (first: number, last: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
    errorMessage: string,
): Promise<T[]> {
    const rows: T[] = [];
    for (let first = 0; ; first += PAGE_SIZE) {
        const { data, error } = await readPage(first, first + PAGE_SIZE - 1);
        if (error || !data) throw new Error(errorMessage);
        rows.push(...data);
        if (data.length < PAGE_SIZE) return rows;
    }
}

export function readAutoTickItems(admin: AutoTickAdmin, { organizationId, clientId }: GuidedSetupScope) {
    return readAutoTickPages(
        (first, last) => admin.from('marketing_plan_items')
            .select('id, title, template_key, task_id, status, updated_at')
            .eq('organization_id', organizationId)
            .eq('client_id', clientId)
            .order('id')
            .range(first, last)
            .returns<AutoTickItemRow[]>(),
        'Unable to load marketing plan items for guided setup',
    );
}

/** Both transitions use the same compare-and-set and audit write. */
export async function changeAndLogAutoTick(
    admin: AutoTickAdmin,
    { organizationId, clientId }: GuidedSetupScope,
    item: AutoTickItemRow,
    next: 'todo' | 'done',
    eventType: typeof AUTO_TICK_EVENT | typeof AUTO_TICK_UNDO_EVENT,
    metadata: (updated: Pick<AutoTickItemRow, 'title' | 'updated_at'>) => Record<string, unknown>,
): Promise<boolean> {
    function change(status: MarketingPlanItemStatus, updatedAt: string, expectedStatus: MarketingPlanItemStatus, expectedAt: string) {
        return admin.from('marketing_plan_items')
            .update({ status, updated_at: updatedAt })
            .eq('organization_id', organizationId)
            .eq('client_id', clientId)
            .eq('id', item.id)
            .eq('status', expectedStatus)
            .is('task_id', null)
            .eq('updated_at', expectedAt)
            .select('title, updated_at')
            .returns<Pick<AutoTickItemRow, 'title' | 'updated_at'>[]>();
    }

    // PostgreSQL parses 'now' as the current transaction timestamp.
    const changed = await change(next, 'now', item.status, item.updated_at);
    if (changed.error) throw new Error(`Unable to change guided setup plan item ${item.id}`);
    const updated = changed.data?.[0];
    if (!updated) return false;

    const audit = {
        id: randomUUID(),
        organization_id: organizationId,
        client_id: clientId,
        event_type: eventType,
        actor_name: 'Guided setup',
        metadata: metadata(updated),
    };
    const inserted = await admin.from('client_activity_log').insert(audit);
    if (!inserted.error) return true;

    // A rejected insert can be compensated only while this update still owns the row.
    if (inserted.status >= 400 && inserted.status < 500 && inserted.status !== 408) {
        const reverted = await change(item.status, item.updated_at, next, updated.updated_at);
        if (!reverted.error && reverted.data?.length) {
            throw new Error(`Audit rejected for guided setup plan item ${item.id}. The item change was reverted.`);
        }
    } else {
        // If the response was lost, retry with the same ID so a committed insert cannot duplicate.
        const retried = await admin.from('client_activity_log').upsert(audit, { onConflict: 'id', ignoreDuplicates: true });
        if (!retried.error) return true;
    }
    throw new Error(`Unable to confirm audit event ${audit.id} for guided setup plan item ${item.id}`);
}
