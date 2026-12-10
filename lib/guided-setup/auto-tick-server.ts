import { toPublicIntegration } from '../integrations/public-integration';
import { deriveGoogleAccess, GOOGLE_ACCESS_SERVICES } from '../onboarding/google-access';
import { planAutoTicks } from './auto-tick';
import { AUTO_TICK_EVENT, changeAndLogAutoTick, readAutoTickItems, type AutoTickAdmin } from './auto-tick-store';
import type { GuidedSetupScope } from './handlers';

/** Reconcile only the plan rows of a client whose scope the caller already authorized. */
export async function applyAutoTicks(admin: AutoTickAdmin, scope: GuidedSetupScope) {
    const [integrations, items] = await Promise.all([
        admin.from('client_integrations')
            .select('id, organization_id, client_id, service, credentials, connected_at, sync_status, error_message')
            .eq('organization_id', scope.organizationId)
            .eq('client_id', scope.clientId)
            .in('service', GOOGLE_ACCESS_SERVICES),
        readAutoTickItems(admin, scope),
    ]);
    if (integrations.error) throw new Error('Unable to load Google connection status for guided setup');

    const googleAccess = deriveGoogleAccess(integrations.data.map(toPublicIntegration));
    const { tick, skippedLinked } = planAutoTicks({
        access: googleAccess,
        items: items.map(item => ({
            id: item.id,
            title: item.title,
            templateKey: item.template_key,
            status: item.status,
            taskId: item.task_id,
        })),
    });

    let ticked = 0;
    const itemsById = new Map(items.map(item => [item.id, item]));
    for (const candidate of tick) {
        const item = itemsById.get(candidate.itemId)!;
        const changed = await changeAndLogAutoTick(admin, scope, item, 'done', AUTO_TICK_EVENT, updated => ({
            item_id: item.id,
            title: updated.title,
            previous_status: candidate.previousStatus,
            source_connection: candidate.source,
            match: candidate.match,
            ticked_at: updated.updated_at,
        }));
        if (changed) ticked++;
    }
    return { googleAccess, ticked, skippedLinked };
}
