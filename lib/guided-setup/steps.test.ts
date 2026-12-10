import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleAccess } from '../onboarding/google-access.ts';
import { guidedSetupProgress } from './steps.ts';

const googleAccess: GoogleAccess = { gsc: 'connected', ga4: 'connected', gtm: 'not-connected' };
const facts = { googleAccess, keywords: ['roof repair'], rivals: ['example.com'] };

test('progress counts the two built steps in order and treats missing GTM as optional', () => {
    const progress = guidedSetupProgress(facts);
    assert.equal(progress.total, 5);
    assert.equal(progress.done, 2);
    assert.deepEqual(progress.steps.map(({ id, label, built, done, state }) => [id, label, built, done, state]), [
        ['business-profile', 'Business profile', false, false, 'coming_soon'],
        ['connect-tracking', 'Connect tracking', true, true, 'done'],
        ['keywords-competitors', 'Keywords & competitors', true, true, 'done'],
        ['team-workspace', 'Team workspace', false, false, 'coming_soon'],
        ['turn-on-tools', 'Turn on tools', false, false, 'coming_soon'],
    ]);
});

test('tracking requires both primary connections and keywords require a competitor', () => {
    for (const access of [
        { ...googleAccess, gsc: 'pick' } as const,
        { ...googleAccess, ga4: 'needs-reconnect' } as const,
    ]) {
        assert.equal(guidedSetupProgress({ ...facts, googleAccess: access }).steps[1].done, false);
    }
    for (const missing of [{ keywords: ['  '] }, { rivals: [] }]) {
        assert.equal(guidedSetupProgress({ ...facts, ...missing }).steps[2].done, false);
    }
});

test('skipping a built step overrides completed facts and leaves coming-soon steps unbuilt', () => {
    const progress = guidedSetupProgress({ ...facts, skippedSteps: ['connect-tracking', 'team-workspace'] });
    assert.equal(progress.done, 1);
    assert.equal(progress.steps[1].state, 'skipped');
    assert.equal(progress.steps[1].done, false);
    assert.equal(progress.steps[3].state, 'coming_soon');
});
