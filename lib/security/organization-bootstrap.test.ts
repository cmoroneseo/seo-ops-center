import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupOrganization } from './organization-bootstrap';

const organization = {
    id: 'org-new',
    name: 'Agency',
    slug: 'agency-2',
    subscription_status: 'trialing',
    plan_type: 'starter',
    created_at: '2026-08-20T00:00:00.000Z',
} as const;

test('setup sends only the agency name to one atomic RPC and can skip seeding', async () => {
    const calls: unknown[] = [];
    const result = await setupOrganization({ name: 'Agency', seedDemo: false }, {
        rpc(name, args) {
            calls.push([name, args]);
            return { single: async () => ({ data: organization, error: null }) };
        },
        seedOrganization: async () => assert.fail('Demo data was not requested'),
    });

    assert.deepEqual(calls, [['create_organization_with_owner', { p_name: 'Agency' }]]);
    assert.deepEqual(result, { organization, seedError: null });
});

for (const mode of ['returned', 'thrown'] as const) {
    test(`setup surfaces a ${mode} seed failure and retries in the existing organization`, async () => {
        let creates = 0;
        let seedAttempts = 0;
        const dependencies = {
            rpc: () => {
                creates++;
                return { single: async () => ({ data: organization, error: null }) };
            },
            seedOrganization: async (id: string) => {
                assert.equal(id, organization.id);
                if (++seedAttempts > 1) return { success: true };
                if (mode === 'thrown') throw new Error('Seed failed');
                return { success: false, error: 'Seed failed' };
            },
        };

        const first = await setupOrganization({ name: 'Agency', seedDemo: true }, dependencies);
        assert.deepEqual(first.organization, organization);
        assert.match(first.seedError ?? '', /agency was created.*demo data/i);
        assert.match(first.seedError ?? '', /Seed failed/);

        const retry = await setupOrganization({
            name: 'Agency',
            seedDemo: true,
            organization: first.organization,
        }, dependencies);
        assert.deepEqual(retry, { organization, seedError: null });
        assert.equal(creates, 1);
        assert.equal(seedAttempts, 2);
    });
}
