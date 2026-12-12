import test from 'node:test';
import assert from 'node:assert/strict';
import type { DashboardSession } from '../organization/dashboard-session';
import { ownerPilot, selectedPilotClient } from './owner-pilot';
import { dashboardExperience } from './experience';

const org = 'a0000000-1234-1234-1234-012345678901';
const owner = 'b0000000-1234-1234-1234-012345678902';
const other = 'c0000000-1234-1234-1234-012345678903';
const env = { SEO_OPS_OWNER_PILOT: 'true', SEO_OPS_OWNER_ORG_ID: org, SEO_OPS_OWNER_USER_ID: owner };
function session(role = 'owner', userId = owner, organizationId = org) {
    return { organization: { id: org }, memberships: [{ role, userId, organizationId }] } as DashboardSession;
}
test('only the configured owner in the selected organization can enter the pilot', () => {
    assert.deepEqual(ownerPilot(env, session()), { organizationId: org, userId: owner });
    for (const role of ['admin', 'member', 'viewer']) assert.equal(ownerPilot(env, session(role)), null);
    assert.equal(ownerPilot(env, session('owner', other)), null);
    assert.equal(ownerPilot(env, session('owner', owner, other)), null);
    assert.equal(
        ownerPilot(env, { ...session(), organization: { ...session().organization!, id: other } }),
        null,
    );
    assert.equal(ownerPilot(env, null), null);
    assert.equal(ownerPilot(env, { ...session(), memberships: [] }), null);
});
test('switch and single-ID checks fail closed and can be rolled back independently', () => {
    for (const flag of ['false', '1', '', undefined])
        assert.equal(ownerPilot({ ...env, SEO_OPS_OWNER_PILOT: flag }, session()), null);
    for (const value of ['*', owner + ',' + other, '', undefined]) {
        assert.equal(ownerPilot({ ...env, SEO_OPS_OWNER_USER_ID: value }, session()), null);
        assert.equal(ownerPilot({ ...env, SEO_OPS_OWNER_ORG_ID: value }, session()), null);
    }
    assert.equal(dashboardExperience(env, org), null);
});
test('production never inherits the broad preview on client or staff pages', () => {
    const broad = { SEO_OPS_PREVIEW: 'true', SEO_OPS_PREVIEW_ORGS: org, NODE_ENV: 'production' };
    assert.equal(dashboardExperience(broad, org), null);
    assert.equal(dashboardExperience({ ...broad, ...env, VERCEL_ENV: 'production' }, org), null);
    assert.equal(dashboardExperience({ ...broad, VERCEL_ENV: 'preview' }, org)?.organizationId, org);
    assert.equal(dashboardExperience({ ...broad, ...env, VERCEL_ENV: 'preview' }, org), null);
    assert.equal(ownerPilot(broad, session()), null);
});
test('explicit invalid or out-of-scope clients cannot fall through to a different client', () => {
    const clients = [{ id: org }, { id: other }];
    assert.equal(selectedPilotClient(clients), clients[0]);
    assert.equal(selectedPilotClient(clients, other), clients[1]);
    for (const id of ['', owner, [other, org], '../tasks'])
        assert.equal(selectedPilotClient(clients, id), null);
    assert.equal(selectedPilotClient([]), null);
});
