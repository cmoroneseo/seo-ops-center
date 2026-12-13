import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignRoadmap } from './campaign-pilot';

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
    const result = report({ ...row, state: 'completed_verified', evidence_url: 'https://example.org/a', verified_on: '2025-01-01' });
    assert.match(result.rows[0].stateLabel, /stale/);
    assert.ok(!JSON.stringify(result).includes('example.org'));
});

test('reject mismatched organizations, clients and invalid states', () => {
    for (const patch of [{ organization_id: 'other' }, { client_id: 'other' }, { state: 'unknown' }]) {
        assert.throws(() => report({ ...row, ...patch }));
    }
});
