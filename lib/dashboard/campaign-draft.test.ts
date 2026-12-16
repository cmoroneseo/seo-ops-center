import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campaignDraft } from './campaign-draft.ts';
import { guidance, type ApprovedGuidance } from './brand-intelligence.ts';

const entry = (kind: ApprovedGuidance['entries'][number]['kind'], label: string, value: string) =>
    ({ id: label, kind, label, value, source: 'Client call', effective: '2026-12-01', status: 'Approved' as const });

const pilot = {
    client: 'Sample HVAC', month: '2026-12', due: 3, scheduled: 1, hours: '8',
    focus: '', pending: ['Verify tracking'],
    opportunities: [{query: 'heating repair', position: 8}, {query:'Heating repair', position:9}],
    linked: false, analyticsReady: false, guidance: { revision: 0, entries: [] },
};

test('draft accounts for the calendar, deduplicates queries and flags missing evidence', () => {
    const plan = campaignDraft(pilot);
    assert.equal(plan.slots.length, 2);
    assert.match(plan.slots[1], /uncovered/);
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

test('approved facts become claims, voice sets tone and customer insights only shape angles', () => {
    const plan = campaignDraft({...pilot, guidance: { revision: 7, entries: [
        entry('Fact', 'Service area', 'Riverside County'),
        entry('Fact', 'Warranty', '10-year parts warranty'),
        entry('Voice', 'Tone', 'Short, friendly sentences.'),
        entry('Customer insight', 'Pricing transparency', 'Pricing transparency · 3 matching excerpts'),
    ]}});
    const [claims, voice, insights] = plan.rules;
    assert.match(claims, /10-year parts warranty/);
    assert.doesNotMatch(claims, /Pricing transparency/);
    assert.match(voice, /Short, friendly sentences/);
    assert.match(insights, /Pricing transparency.*never as claims/);
    assert.match(plan.objective, /in Riverside County/);
    assert.equal(plan.revision, 7);
    assert.match(plan.summary, /Brand guidance version 7/);
    assert.ok(!plan.missing.some(item => /facts|voice|Service area/i.test(item)));
});

test('each approved guidance entry appears once in the draft rules', () => {
    const entries = [
        entry('Fact', 'Warranty', '10-year parts warranty'),
        entry('Voice', 'Tone', 'Short, friendly sentences.'),
        entry('Customer insight', 'After-hours calls', 'Customers call after the shop closes.'),
    ];
    const plan = campaignDraft({ ...pilot, guidance: { revision: 4, entries } });
    const rules = plan.rules.join('\n');
    for (const row of entries) {
        const value = row.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        assert.match(rules, new RegExp(value));
        assert.equal(rules.split(row.value).length - 1, 1, row.label);
    }
    assert.match(rules, /After-hours calls — Customers call after the shop closes/);
    // Source lines from the guidance panel are a different shape. The rules already carry the wording.
    for (const line of guidance(entries)) assert.equal(rules.includes(line), false);
});

test('without approved guidance the draft withholds claims and lists what is missing', () => {
    const empty = campaignDraft(pilot);
    assert.match(empty.rules[0], /no business claims/);
    assert.equal(empty.rules.length, 2);
    assert.match(empty.source, /No approved brand guidance yet/);
    for (const item of ['Approved business facts', 'Approved brand voice', 'Service area', 'A linked Basecamp project and website domain'])
        assert.ok(empty.missing.includes(item), item);
    const failed = campaignDraft({...pilot, guidance: null});
    assert.ok(failed.missing.includes('Brand and voice guidance (not available)'));
    assert.equal(failed.revision, null);
    assert.match(failed.summary, /Missing before approval/);
});

test('a fully supplied intake reports nothing missing', () => {
    const plan = campaignDraft({...pilot, linked: true, analyticsReady: true, guidance: { revision: 2, entries: [
        entry('Fact', 'Service area', 'Riverside'), entry('Voice', 'Tone', 'Plain and direct.'),
    ]}});
    assert.deepEqual(plan.missing, []);
    assert.doesNotMatch(plan.summary, /Missing before approval/);
});

test('without keyword research the placeholder content idea appears once', () => {
    const plan = campaignDraft({...pilot, opportunities: [], scheduled: 0, due: 3});
    assert.deepEqual(plan.slots, ['Select an uncovered service topic after checking the calendar']);
    assert.equal(plan.summary.split('Select an uncovered service topic').length - 1, 1);
});

test('identical content ideas are listed once', () => {
    const plan = campaignDraft({...pilot, opportunities: [{query: 'heating repair', position: 8}], scheduled: 0, due: 4});
    assert.deepEqual(plan.slots, ['heating repair', 'Select an uncovered service topic after checking the calendar']);
});
