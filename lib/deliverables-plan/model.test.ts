import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateClientSetup, type ClientSetupInput } from '../client-setup';
import { deliverablesPlanEnabled } from './flag';
import {
    canSwitchClientToDeliverables, deliverableCadenceLabels, deliverablesPlanHasGbp, lineToCommitment,
    validateDeliverablePlanLines, type DeliverablePlanLine,
} from './types';

const line: DeliverablePlanLine = { id: 'a', type: 'articles', quantity: 1, cadence: 'monthly' };
const input: ClientSetupInput = {
    requestId: 'id', organizationId: 'org', name: 'Test', website: '', accountManagerId: '',
    onboardingDate: '2026-01-01', launchDate: '', seoHours: 0,
    scope: { version: 1, mode: 'deliverables', hoursMode: 'committed', contentPieces: 0, gbp: false,
        gbpUsesSeoHours: false, listings: false, onboardingBudget: 'separate', deliverables: [line] },
};

test('only literal true enables the public flag and the example leaves it unset', () => {
    for (const value of [undefined, '', 'false', '1', 'TRUE', 'true']) {
        assert.equal(deliverablesPlanEnabled({ NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED: value }), value === 'true');
    }
    const example = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
    assert.deepEqual(example.match(/^NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED=.*$/gm), ['NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED=']);
});

test('commitment mapping uses the contract subtype and human label', () => {
    for (const [subtype, type, title] of [
        ['articles', 'Content', 'Articles'], ['page_improvements', 'Content', 'Page improvements'],
        ['gbp_upkeep', 'GBP', 'GBP upkeep'], ['reviews', 'Other', 'Reviews'],
        ['technical_checks', 'Other', 'Technical checks'], ['other', 'Other', 'Other'],
    ] as const) {
        assert.deepEqual(lineToCommitment({ ...line, type: subtype }), { subtype, type, title });
    }
    assert.equal(lineToCommitment({ ...line, type: 'other', label: ' Intake ' }).title, 'Intake');
    assert.deepEqual(deliverableCadenceLabels, { monthly: 'Monthly', quarterly: 'Quarterly', one_time: 'One-time' });
});

test('line validation rejects malformed JSON, duplicate IDs, untrimmed fields and invalid bounds', () => {
    for (const bad of [
        undefined, null, {}, [], [null], [line, line], Array.from({ length: 51 }, (_, i) => ({ ...line, id: String(i) })),
        ...[{ id: '' }, { id: ' a' }, { id: 1 }, { id: 'x'.repeat(81) }, { label: 'x'.repeat(121) },
            { label: ' test' }, { label: null }, { type: 'other' }, { type: 'other', label: '' },
            { type: 'other', label: '  ' }, { type: 'constructor' }, { type: 'blog' },
            { cadence: 'weekly' }, { quantity: 0 }, { quantity: '1' }, { quantity: 1000 }, { quantity: 0.5 },
        ].map(patch => [{ ...line, ...patch }]),
    ]) assert.ok(validateDeliverablePlanLines(bad));
    assert.equal(validateDeliverablePlanLines(Array.from({ length: 50 }, (_, i) => ({
        ...line, type: 'other', id: String(i).padStart(80, '0'), quantity: 999, label: 'x'.repeat(120),
    }))), null);
});

test('deliverables setup requires valid lines and zero hours and content, leaving other modes unchanged', () => {
    const validate = (scope = input.scope, seoHours = 0) => validateClientSetup({ ...input, scope, seoHours }, '2026-01-02');
    assert.equal(validate(), null);
    for (const hours of [1, -1, NaN, Infinity]) assert.ok(validate(input.scope, hours));
    for (const patch of [{ deliverables: undefined }, { deliverables: [] }, { deliverables: [{ ...line, quantity: 0 }] },
        { contentPieces: 2 }, { tier: 'unknown' as const }]) {
        assert.ok(validate({ ...input.scope, ...patch } as ClientSetupInput['scope']));
    }
    assert.equal(validate({ ...input.scope, mode: 'monthly' }), 'Choose at least one service.');
    assert.equal(validate({ ...input.scope, mode: 'monthly' }, 5), null);
    assert.equal(validate({ ...input.scope, mode: 'custom' }), null);
    assert.equal(validate({ ...input.scope, mode: 'custom' }, 5), null);
});

test('switching requires an existing non-Deliverables scope, no contracted hours and a start date', () => {
    const monthly = { seoHours: 0, setupScope: { mode: 'monthly' }, onboardingDate: '2025-01-01' };
    const custom = { seoHours: null, setupScope: { mode: 'custom' }, launchDate: '2025-02-01' };
    assert.equal(canSwitchClientToDeliverables(monthly), true);
    assert.equal(canSwitchClientToDeliverables(custom), true);
    assert.equal(canSwitchClientToDeliverables({ seoHours: null, launchDate: custom.launchDate }), false);
    assert.equal(canSwitchClientToDeliverables({ ...monthly, setupScope: null }), false);
    assert.equal(canSwitchClientToDeliverables({ ...monthly, onboardingDate: undefined }), false);
    assert.equal(canSwitchClientToDeliverables({ ...custom, launchDate: '', onboardingDate: null }), false);
    assert.equal(canSwitchClientToDeliverables({ ...custom, seoHours: 5 }), false);
    assert.equal(canSwitchClientToDeliverables({ ...monthly, setupScope: input.scope }), false);
});

test('GBP is enabled only when a plan includes GBP upkeep', () => {
    assert.equal(deliverablesPlanHasGbp([]), false);
    assert.equal(deliverablesPlanHasGbp([{ ...line, label: 'GBP upkeep' }]), false);
    assert.equal(deliverablesPlanHasGbp([line, { ...line, id: 'b', type: 'gbp_upkeep' }]), true);
});
