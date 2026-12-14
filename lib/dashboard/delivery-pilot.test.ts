import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryMonth, deliveryReport, type PromiseRow, type DeliveryRow } from './delivery-pilot';

const today = '2026-12-13';
const plan: PromiseRow = {
    id: 'c', title: 'Articles', type: 'Content', starts_on: '2026-12-16', ends_on: null,
    cadence: 'monthly', is_active: true, total_quantity: null, quantity_per_month: 4,
};
const item: DeliveryRow = {
    id: 'a', type: 'Content', title: 'Guide', status: 'Review', commitment_id: 'c', due_date: '2026-12-12',
};
const scheduled = (patch: Partial<PromiseRow>) =>
    deliveryReport('client', '2026-12', today, [{ ...plan, ...patch }], [], []).cells[0].promised;

test('only single calendar months accepted, with a Pacific default', () => {
    assert.equal(deliveryMonth(undefined, today), '2026-12');
    assert.equal(deliveryMonth('2025-01', today), '2025-01');
    for (const value of [['2026-12'], '2026-13', '', '2026-00', '2026-1']) assert.equal(deliveryMonth(value, today), null);
});

test('matrix cadence, partial months, inactive and one-time end dates', () => {
    assert.equal(scheduled({}), 3);
    assert.equal(scheduled({ is_active: false }), 0);
    assert.equal(scheduled({ cadence: 'quarterly' }), 0);
    assert.equal(scheduled({ cadence: 'one_time', total_quantity: 5 }), 5);
    assert.equal(scheduled({ cadence: 'one_time', total_quantity: 5, ends_on: '2027-01-10' }), 0);
});

test('issued obligations survive reductions, completed and due-today records are not overdue', () => {
    const report = deliveryReport('client', '2026-12', today, [{ ...plan, is_active: false }], [
        item, { ...item, id: 'b', status: 'Published' }, { ...item, id: 'd', due_date: today },
    ], [{ id: 't', deliverable_id: 'a', title: 'Review', status: 'todo' }]);
    assert.equal(report.cells[0].promised, 3);
    assert.equal(report.cells[0].delivered, 1);
    assert.equal(report.cells[0].overdue, 1);
    assert.deepEqual(report.items.map(i => [i.overdue, i.tasks.length]), [[true, 1], [false, 0], [false, 0]]);
});

test('ad hoc approvals have no configured target and unrelated tasks stay out', () => {
    const report = deliveryReport('client', '2026-12', today, [], [{ ...item, commitment_id: null, status: 'Approved' }],
        [{ id: 't', deliverable_id: 'other', title: 'Review', status: 'todo' }]);
    assert.equal(report.cells[0].promisedConfigured, false);
    assert.equal(report.cells[0].delivered, 1);
    assert.deepEqual(report.items[0].tasks, []);
});
