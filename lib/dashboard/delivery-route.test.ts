import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { redesignedDeliveryHref, redesignedDeliveryView } from './delivery-route';

function flag(t: TestContext, enabled: boolean) {
    const key = 'NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED';
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = String(enabled);
}

const plan = { id: 'c/1', setupScope: { mode: 'deliverables' } };
const monthly = { id: 'c/1', setupScope: { mode: 'monthly' } };

test('redesigned Delivery stays in SearchView only for flagged Deliverables-plan clients', t => {
    flag(t, true);
    assert.equal(redesignedDeliveryView(plan), true);
    assert.equal(redesignedDeliveryHref(plan, 28), '/workspace/c%2F1?tab=overview&studio=deliverables');
    assert.equal(redesignedDeliveryHref(plan, 7), '/workspace/c%2F1?tab=overview&studio=deliverables&days=7');
    assert.equal(redesignedDeliveryView(monthly), false);
    assert.equal(redesignedDeliveryHref(monthly, 28), '/workspace/c%2F1?tab=deliverables');
    assert.equal(redesignedDeliveryHref({ id: 'hourly' }, 28), '/workspace/hourly?tab=deliverables');
});

test('the flag keeps every client on the Classic Delivery tab', t => {
    flag(t, false);
    assert.equal(redesignedDeliveryView(plan), false);
    assert.equal(redesignedDeliveryHref(plan, 28), '/workspace/c%2F1?tab=deliverables');
    assert.equal(redesignedDeliveryHref(monthly, 7), '/workspace/c%2F1?tab=deliverables');
});
