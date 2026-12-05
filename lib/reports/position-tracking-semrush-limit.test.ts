import assert from 'node:assert/strict';
import test from 'node:test';
import { SemrushPositionProviderError } from './position-tracking-semrush-provider';
import { createSemrushPositionTrackingHandler } from './position-tracking-semrush-route';

const team = '11111111-1111-4111-8111-111111111111';
const client = '22222222-2222-4222-8222-222222222222';

for (const [status, kind, message] of [
    [429, 'rate_limit', 'Semrush is receiving too many requests right now. Wait a moment and try again.'],
    [403, 'units', 'Semrush reported that no API units are left. Check the unit balance and try again later.'],
] as const) {
    test(`route shows the Semrush ${kind} message`, async () => {
        const handler = createSemrushPositionTrackingHandler({
            authorize: async () => ({ ok: true, organizationId: team, userId: 'user', role: 'owner' }),
            clientExists: async () => true,
            loadConfig: async () => ({ apiKey: 'synthetic-test-value', projectId: '123' }),
            listCampaigns: async () => { throw new SemrushPositionProviderError(status, kind); },
            now: () => new Date('2026-12-04T12:00:00Z'),
        });
        const response = await handler(new Request('https://example.test/report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ team, client, action: 'campaigns' }),
        }));
        assert.equal(response.status, 429);
        assert.deepEqual(await response.json(), { error: message });
    });
}
