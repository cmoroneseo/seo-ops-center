import test from 'node:test';
import assert from 'node:assert/strict';
import type { DashboardSession } from '../organization/dashboard-session';
import { ownerDesignExperience } from './owner-design';
import { ownerPilot } from './owner-pilot';
import { activeExperience } from './experience';

const org = 'a0000000-1234-1234-1234-012345678901';
const owner = 'b0000000-1234-1234-1234-012345678902';
const staff = 'c0000000-1234-1234-1234-012345678903';
const otherOrg = 'd0000000-1234-1234-1234-012345678904';
const flags = {
    SEO_OPS_OWNER_PILOT: 'true', SEO_OPS_OWNER_ORG_ID: org, SEO_OPS_OWNER_USER_ID: owner,
    SEO_OPS_OWNER_DESIGN: 'true', SEO_OPS_OPERATIONS_WORKSPACE: 'true', SEO_OPS_TASK_WORKSPACE: 'true',
    SEO_OPS_CLIENT_DIRECTORY: 'true', SEO_OPS_TASK_PILOT: 'true', SEO_OPS_DELIVERABLE_PILOT: 'true',
    SEO_OPS_CAMPAIGN_PILOT: 'true', NEXT_PUBLIC_CAMPAIGN_WORKSPACE: 'true',
};
function session(userId = owner, role = 'owner', organizationId = org): DashboardSession {
    return { organization: { id: organizationId }, memberships: [{ userId, role, organizationId }] } as DashboardSession;
}
// What DashboardShell renders: the redesign needs the owner pilot identity,
// an available design, and a presentation selected for this org and route.
function redesignShown(env: Record<string, string | undefined>, s: DashboardSession | null, cookie: string | undefined, path = '/dashboard') {
    const { available, experience } = ownerDesignExperience(env, s, cookie);
    return !!(ownerPilot(env, s) && available && activeExperience(experience, s?.organization?.id, path));
}

test('the verified owner sees the redesign only after opting in, and Back to Classic removes it', () => {
    assert.equal(redesignShown(flags, session(), 'on'), true);
    assert.equal(redesignShown(flags, session(), undefined), false, 'Classic is the default');
    assert.equal(ownerDesignExperience(flags, session(), undefined).available, true, 'entry button is offered');
    for (const stale of ['off', 'ON', 'true', '1', ''])
        assert.equal(redesignShown(flags, session(), stale), false);
});

test('a saved presentation cookie alone never unlocks the redesign', () => {
    const blocked: [string, DashboardSession | null][] = [
        ['signed out', null],
        ['second staff user in the owner org', session(staff, 'owner')],
        ['admin in the owner org', session(owner, 'admin')],
        ['member in the owner org', session(owner, 'member')],
        ['viewer in the owner org', session(owner, 'viewer')],
        ['owner of another organization', session(owner, 'owner', otherOrg)],
        ['owner org selected without a membership (portal or client user)', { ...session(), memberships: [] }],
        ['no organization selected', { ...session(), organization: null }],
    ];
    for (const [label, s] of blocked) {
        const result = ownerDesignExperience(flags, s, 'on');
        assert.deepEqual(result, { available: false, experience: null }, label);
        assert.equal(redesignShown(flags, s, 'on'), false, label);
    }
});

test('every Phase 7 switch and an exact SEO_OPS_OWNER_DESIGN=true are required', () => {
    for (const key of Object.keys(flags)) {
        assert.equal(redesignShown({ ...flags, [key]: undefined }, session(), 'on'), false, key + ' missing');
        assert.equal(redesignShown({ ...flags, [key]: 'false' }, session(), 'on'), false, key + ' false');
    }
    for (const value of ['TRUE', 'True', ' true', 'true ', '1', 'yes', 'on', '']) {
        assert.equal(redesignShown({ ...flags, SEO_OPS_OWNER_DESIGN: value }, session(), 'on'), false, JSON.stringify(value));
    }
    for (const value of ['*', owner + ',' + staff, owner.toUpperCase() + 'x']) {
        assert.equal(redesignShown({ ...flags, SEO_OPS_OWNER_USER_ID: value }, session(), 'on'), false);
        assert.equal(redesignShown({ ...flags, SEO_OPS_OWNER_ORG_ID: value }, session(), 'on'), false);
    }
});

test('portal, public and token routes never render the redesign, even for the owner', () => {
    for (const path of ['/', '/login', '/portal', '/portal/pending', '/portal/reports/1', '/r/token',
        '/review/token', '/events/token', '/roadmap/token', '/tools/serp', '/workspace/a/b', '/experience']) {
        assert.equal(redesignShown(flags, session(), 'on', path), false, path);
    }
    // The client-side org switch cannot carry the redesign into another organization.
    const { experience } = ownerDesignExperience(flags, session(), 'on');
    assert.equal(activeExperience(experience, otherOrg, '/dashboard'), null);
});
