import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RankTrackerRow } from '../sync/fetchAhrefsRankTracker';
import { ahrefsPositionCsv, ahrefsPositionRows, createAhrefsPositionTrackingHandler } from './position-tracking-ahrefs';

const team = '00000000-0000-4000-8000-000000000001';
const client = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const now = new Date('2026-11-30T20:00:00Z');
const fullPath = 'https://app.example/api/reports/position-tracking/ahrefs';
const rank: RankTrackerRow = {
    keyword: 'plumbing', position: 2, positionPrev: 5, positionDiff: 3, volume: null,
    url: 'https://example.com/plumbing', location: 'Corona, California', traffic: null,
    keywordDifficulty: null, locationPrevious: 'Corona, California',
    checkedAt: '2026-11-29T12:00:00Z', checkedAtPrevious: '2026-11-16T12:00:00Z',
};

function request(overrides: Record<string, unknown> = {}, origin = 'https://app.example') {
    return new Request(fullPath, {
        method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ team, client, days: '14', currentDate: '2026-11-30', device: 'mobile', ...overrides }),
    });
}

test('Ahrefs uses the exact requested snapshot dates, stored project scope and the row cap', async () => {
    let called = 0;
    const handler = createAhrefsPositionTrackingHandler({
        enabled: () => true,
        authorize: async () => ({ ok: true, organizationId: team, userId: 'staff', role: 'member' }),
        clientExists: async (organizationId, clientId) => organizationId === team && clientId === client,
        getRanks: async (...args) => {
            called += 1;
            assert.deepEqual(args, [client, '2026-11-16', '2026-11-30', {
                organizationId: team, device: 'mobile', limit: 100, sortBy: 'position', sortDir: 'asc', includeSnapshotDetails: true,
            }]);
            return { status: 'ok', rows: [rank] };
        },
        now: () => now,
    });
    assert.equal((await handler(request({ team: other }))).status, 409);
    assert.equal((await handler(request({ client: other }))).status, 404);
    assert.equal((await handler(request({ currentDate: '2026-11-31' }))).status, 400);
    assert.equal((await handler(request({ currentDate: '2026-12-01' }))).status, 400);
    assert.equal((await handler(request({ currentDate: '2026-01-01' }))).status, 400);
    assert.equal((await handler(request({ device: 'tablet' }))).status, 400);
    assert.equal((await handler(request({ days: '90' }))).status, 400);
    assert.equal((await handler(request({}, 'https://other.example'))).status, 403);
    const response = await handler(request());
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), {
        state: 'ready', device: 'mobile', currentDate: '2026-11-30', priorDate: '2026-11-16',
        rows: [{
            keyword: 'plumbing', location: 'Corona, California', priorLocation: 'Corona, California',
            position: 2, priorPosition: 5, movement: 3, rankingUrl: 'https://example.com/plumbing',
            checkedAt: '2026-11-29', priorCheckedAt: '2026-11-16',
        }], rowLimit: 100,
    });
    assert.equal(called, 1);
});

test('viewers cannot trigger a provider request; unconfigured returns a dedicated state and errors do not leak provider text', async () => {
    let role: 'viewer' | 'owner' = 'viewer';
    let status: 'not_configured' | 'error' = 'not_configured';
    let called = 0;
    const handler = createAhrefsPositionTrackingHandler({
        enabled: () => true,
        authorize: async () => ({ ok: true, organizationId: team, userId: 'staff', role }),
        clientExists: async () => true,
        getRanks: async () => {
            called += 1;
            return status === 'error' ? { status, message: 'provider-private-diagnostic' } : { status };
        },
        now: () => now,
    });
    assert.equal((await handler(request())).status, 403);
    assert.equal(called, 0);
    role = 'owner';
    assert.deepEqual(await (await handler(request())).json(), { state: 'not_configured' });
    status = 'error';
    const error = await handler(request());
    assert.equal(error.status, 502);
    assert.doesNotMatch(await error.text(), /provider-private-diagnostic/);
});

test('Ahrefs rows retain location and checked dates, never invent rank zero, and sanitize URL and CSV', () => {
    const rows = ahrefsPositionRows([
        { ...rank, keyword: '=formula()', locationPrevious: 'Different city' },
        { ...rank, position: 0, url: 'javascript:alert(1)' },
    ]);
    assert.equal(rows[0].movement, null);
    assert.equal(rows[1].position, null);
    assert.equal(rows[1].rankingUrl, null);
    const csv = ahrefsPositionCsv({ state: 'ready', device: 'mobile', currentDate: '2026-11-30', priorDate: '2026-11-16', rows, rowLimit: 100 }, rows, 'Demo');
    assert.match(csv, /Demo,Ahrefs Rank Tracker,Google organic,mobile,'=formula\(\)/);
    assert.match(csv, /"Corona, California",Different city/);
});

test('Ahrefs stays click-driven and is not disabled with Search Console tracking', () => {
    const component = readFileSync(new URL('../../components/reports/AhrefsPositionTracking.tsx', import.meta.url), 'utf8');
    const route = readFileSync(new URL('../../app/api/reports/position-tracking/ahrefs/route.ts', import.meta.url), 'utf8');
    assert.match(component, /onClick=\{\(\) => void load\(\)\}/);
    assert.doesNotMatch(component, /useEffect\([^;]*void load\(/);
    assert.match(route, /export const POST/);
    assert.doesNotMatch(route, /export const GET|keywordTrackingEnabled/);
});
