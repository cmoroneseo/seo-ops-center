import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignRoadmap, campaignPilotEnabled, strategyPath } from './campaign-pilot';

const row = { id: 'a', organization_id: 'org', client_id: 'client', title: 'Audit', priority: 1, state: 'blocked' };
const report = (...rows: Record<string, unknown>[]) => campaignRoadmap(rows, 'org', 'client', '2026-12-01');

test('unknown dates remain unscheduled and blocked work is counted', () => {
    assert.deepEqual(report(), { rows: [], blocked: 0, next: null });
    const result = report(row);
    assert.equal(result.blocked, 1);
    assert.equal(result.next, null);
    assert.equal(result.rows[0].datesLabel, 'Dates not set');
});

test('only open scheduled work is eligible for next milestone', () => {
    const result = report({ ...row, ends_on: '2026-12-10' },
        { ...row, id: 'b', state: 'completed_verified', ends_on: '2026-12-02' });
    assert.equal(result.next?.initiativeId, 'a');
    assert.equal(result.rows.find(r => r.id === 'b')?.stateLabel, 'Verification incomplete');
});

test('stale proof remains flagged and its URL stays out of the display model', () => {
    const verified = { ...row, state: 'completed_verified', verified_on: '2025-01-01' };
    const result = report({ ...verified, evidence_url: 'https://example.org/a' });
    assert.match(result.rows[0].stateLabel, /stale/);
    assert.deepEqual(result, report({ ...verified, evidence_url: 'https://example.com/b' }));
    assert.doesNotMatch(JSON.stringify(result), /https?:\/\//i);
});

test('reject mismatched organizations, clients and invalid states', () => {
    for (const patch of [{ organization_id: 'other' }, { client_id: 'other' }, { state: 'unknown' }]) {
        assert.throws(() => report({ ...row, ...patch }));
    }
});

test('strategy navigation identifies the client and exact record separately from the checklist', () => {
    assert.equal(strategyPath('client', 'plan'), '/workspace/client/strategy/plan');
    assert.equal(strategyPath('a/b', 'p?tab=campaign'), '/workspace/a%2Fb/strategy/p%3Ftab%3Dcampaign');
});

test('campaign pages require both feature switches before checking owner identity', () => {
    const directory = { SEO_OPS_CLIENT_DIRECTORY: 'true' };
    const campaign = { SEO_OPS_CAMPAIGN_PILOT: 'true' };
    assert.equal(campaignPilotEnabled(directory), false);
    assert.equal(campaignPilotEnabled(campaign), false);
    assert.equal(campaignPilotEnabled({ ...directory, ...campaign }), true);
});
