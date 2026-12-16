import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campaignDraft } from './campaign-draft.ts';

const pilot = {
    client: 'Sample HVAC', month: '2026-12', due: 3, scheduled: 1, hours: '8',
    focus: '', market: 'Riverside', local: true, pending: ['Verify tracking'],
    opportunities: [{query: 'heating repair', position: 8}, {query:'Heating repair', position:9}],
    linked: false, analyticsReady: false,
};

test('draft accounts for the calendar, deduplicates queries and flags missing evidence', () => {
    const plan = campaignDraft(pilot);
    assert.equal(plan.slots.length, 2);
    assert.match(plan.slots[1], /uncovered/);
    assert.match(plan.summary, /Riverside/);
    assert.match(plan.summary, /Hold lead comparisons/);
    assert.match(plan.summary, /Verify the domain/);
    assert.equal(plan.phases.length, 3);
});

test('unknown, full and overbooked calendars do not generate additional slots', () => {
    for (const scheduled of [null, 3, 4]) {
        assert.deepEqual(campaignDraft({...pilot, scheduled}).slots, []);
    }
});

test('a supplied topic takes priority and never inherits another query’s rank', () => {
    const plan = campaignDraft({...pilot, focus:'Cooling systems', pending:[], linked:true});
    assert.equal(plan.target, 'Cooling systems');
    assert.doesNotMatch(plan.basis, /position/);
    assert.doesNotMatch(plan.summary, /Verify tracking|Verify the domain/);
});
