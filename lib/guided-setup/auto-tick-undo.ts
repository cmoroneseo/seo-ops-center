import {
    AUTO_TICK_EVENT, AUTO_TICK_UNDO_EVENT, changeAndLogAutoTick, readAutoTickItems, readAutoTickPages,
    type AutoTickAdmin,
} from './auto-tick-store';
import type { GuidedSetupScope } from './handlers';

type UndoScope = GuidedSetupScope & { since?: string };
type UndoEventRow = { id: string; event_type: string; metadata: Record<string, unknown> };

async function findUndoCandidates(admin: AutoTickAdmin, scope: UndoScope) {
    const since = scope.since === undefined ? undefined : new Date(scope.since).toISOString();
    const [events, items] = await Promise.all([
        readAutoTickPages(
            (first, last) => {
                const query = admin.from('client_activity_log')
                    .select('id, event_type, metadata')
                    .eq('organization_id', scope.organizationId)
                    .eq('client_id', scope.clientId)
                    .in('event_type', [AUTO_TICK_EVENT, AUTO_TICK_UNDO_EVENT]);
                if (since) query.gte('occurred_at', since);
                return query.order('occurred_at', { ascending: false }).order('id').range(first, last).returns<UndoEventRow[]>();
            },
            'Unable to load guided setup audit history',
        ),
        readAutoTickItems(admin, scope),
    ]);
    const undone = new Set(events.filter(event => event.event_type === AUTO_TICK_UNDO_EVENT).map(event => event.metadata.undo_of));
    const itemsById = new Map(items.map(item => [item.id, item]));
    return events.flatMap(event => {
        if (event.event_type !== AUTO_TICK_EVENT || undone.has(event.id)) return [];
        const { item_id: id, previous_status: previousStatus, ticked_at: tickedAt } = event.metadata;
        if (typeof id !== 'string' || previousStatus !== 'todo') return [];
        const item = itemsById.get(id);
        if (!item || item.status !== 'done' || item.task_id !== null || item.updated_at !== tickedAt) return [];
        return [{ item, result: { itemId: item.id, eventId: event.id, restoredStatus: previousStatus } as const }];
    });
}

export async function previewAutoTickUndo(admin: AutoTickAdmin, scope: UndoScope) {
    return (await findUndoCandidates(admin, scope)).map(candidate => candidate.result);
}

export async function undoAutoTicks(admin: AutoTickAdmin, scope: UndoScope) {
    const candidates = await findUndoCandidates(admin, scope);
    const restored = [];
    for (const { item, result } of candidates) {
        const changed = await changeAndLogAutoTick(admin, scope, item, result.restoredStatus, AUTO_TICK_UNDO_EVENT, () => ({
            item_id: result.itemId,
            restored_status: result.restoredStatus,
            undo_of: result.eventId,
        }));
        if (changed) restored.push(result);
    }
    return restored;
}
