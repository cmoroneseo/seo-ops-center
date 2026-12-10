import assert from 'node:assert/strict';
import test from 'node:test';
import { planClientKeywordBackfill } from './backfill-client-keywords.ts';

test('backfill merges profile and map seeds, keeps display case, and scopes deduplication to each client', () => {
    const plan = planClientKeywordBackfill([
        {
            clientId: 'a', organizationId: 'org',
            profileKeywords: ['  Roof\t  Repair ', 'roof repair', 'EXISTING', null, '  ', 'x'.repeat(501), 'bad\0seed'],
            mapKeywords: [['ROOF REPAIR', 'Gutter Cleaning'], [' Gutter cleaning ', 'New Roof'], 'old format'],
            existingKeys: ['existing'],
        },
        { clientId: 'b', organizationId: 'org', profileKeywords: ['roof repair'], mapKeywords: [], existingKeys: [] },
    ]);

    assert.deepEqual(plan, [
        { clientId: 'a', organizationId: 'org', keyword: 'Roof Repair', normalizedKey: 'roof repair', source: 'backfill' },
        { clientId: 'a', organizationId: 'org', keyword: 'Gutter Cleaning', normalizedKey: 'gutter cleaning', source: 'backfill' },
        { clientId: 'a', organizationId: 'org', keyword: 'New Roof', normalizedKey: 'new roof', source: 'backfill' },
        { clientId: 'b', organizationId: 'org', keyword: 'roof repair', normalizedKey: 'roof repair', source: 'backfill' },
    ]);
});

test('backfill plans no writes on a rerun and measures the normalized keyword in characters', () => {
    const client = {
        clientId: 'a', organizationId: 'org',
        profileKeywords: undefined, mapKeywords: [['🏠'.repeat(500), '🏠'.repeat(501)]], existingKeys: [],
    };
    const plan = planClientKeywordBackfill([client]);
    assert.equal(plan.length, 1);
    assert.deepEqual(planClientKeywordBackfill([{ ...client, existingKeys: plan.map(row => row.normalizedKey) }]), []);
});
