import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import { clientSectionHref } from './work';

type DeliveryClient = {
    id: string;
    setupScope?: { mode?: string } | null;
};

/** Redesigned Delivery stays in SearchView for Deliverables-plan clients. */
export function redesignedDeliveryHref(client: DeliveryClient, days: number) {
    if (deliverablesPlanEnabled() && client.setupScope?.mode === 'deliverables') {
        return clientSectionHref(client.id, 'deliverables', days);
    }
    return '/workspace/' + encodeURIComponent(client.id) + '?tab=deliverables';
}

export function redesignedDeliveryView(client: DeliveryClient | undefined) {
    return !!client && deliverablesPlanEnabled() && client.setupScope?.mode === 'deliverables';
}
