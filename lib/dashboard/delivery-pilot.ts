import type { CommitmentCadence, DeliverableType } from '../types';
import { buildFulfillmentCells, commitmentExpected, isLegacyCommitment, isOverdue } from '../deliverables/fulfillment-cells';

export interface PromiseRow {
    id: string; title: string; type: DeliverableType; cadence: CommitmentCadence;
    starts_on: string; ends_on: string | null; is_active: boolean;
    total_quantity: number | null; quantity_per_month: number | null;
    custom_fields?: Record<string, unknown>;
}
export interface DeliveryRow {
    id: string; title: string; type: DeliverableType; status: string;
    commitment_id: string | null; due_date: string | null;
}
export interface LinkedTask {
    id: string; title: string; status: string; deliverable_id: string;
}

export function deliveryMonth(value: unknown, today: string) {
    if (value === undefined) return today.slice(0, 7);
    return typeof value === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value) ? value : null;
}

// Inputs are scoped to one organization and client by the session-bound reader.
export function deliveryReport(clientId: string, month: string, today: string,
    promises: PromiseRow[], deliveries: DeliveryRow[], tasks: LinkedTask[]) {
    const date = new Date(today);
    const legacy = promises.filter(row => isLegacyCommitment({ customFields: row.custom_fields }));
    const commitments = legacy.map(row => ({
        id: row.id, clientId, type: row.type || 'Content', title: row.title, cadence: row.cadence || 'monthly',
        expected: commitmentExpected({
            startsOn: row.starts_on, endsOn: row.ends_on ?? undefined, isActive: row.is_active ?? true,
            cadence: row.cadence || 'monthly', totalQuantity: row.total_quantity ?? undefined,
            quantityPerMonth: Number(row.quantity_per_month ?? 0),
        }, month),
    }));
    const byDelivery = new Map<string, LinkedTask[]>();
    for (const task of tasks) {
        const linked = byDelivery.get(task.deliverable_id) ?? [];
        linked.push(task);
        byDelivery.set(task.deliverable_id, linked);
    }
    const items = deliveries.map(row => {
        const item = {
            id: row.id, clientId, type: row.type || 'Content', title: row.title, status: row.status || 'Pending',
            commitmentId: row.commitment_id ?? undefined, dueDate: row.due_date,
        };
        return { ...item, overdue: isOverdue(item, date), tasks: byDelivery.get(row.id) ?? [] };
    });
    return { commitments, items, cells: buildFulfillmentCells(commitments, items, date) };
}
