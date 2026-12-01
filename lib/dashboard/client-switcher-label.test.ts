import assert from 'node:assert/strict';
import test from 'node:test';

import { clientSwitcherIdentity } from './client-switcher-label.ts';

const demo = [{ id: 'client-1', name: 'Demo Client', chip: 'Active' }];

test('an organization with no clients is a neutral empty state, even with a stored id', () => {
    assert.deepEqual(clientSwitcherIdentity([], 'client-from-another-org'), {
        name: 'No clients yet',
        detail: '',
        empty: true,
    });
    assert.deepEqual(clientSwitcherIdentity([], null), {
        name: 'No clients yet',
        detail: '',
        empty: true,
    });
});

test('a selected client that is missing from a real list stays unknown', () => {
    assert.deepEqual(clientSwitcherIdentity(demo, 'missing'), {
        name: 'Unknown client',
        detail: 'Not in this list',
        empty: false,
    });
    assert.deepEqual(clientSwitcherIdentity(demo, null), {
        name: 'No client',
        detail: 'Agency home',
        empty: false,
    });
    assert.deepEqual(clientSwitcherIdentity(demo, 'client-1'), {
        name: 'Demo Client',
        detail: 'Active',
        empty: false,
    });
});
