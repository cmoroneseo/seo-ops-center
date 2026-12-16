import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { activeClientId, clientListHref, clientListRowClass } from './client-list-nav.ts';

test('a client row links straight to that client page', () => {
    assert.equal(clientListHref('/dashboard', 'vita'), '/workspace/vita');
    assert.equal(clientListHref('/workspace', 'vita'), '/workspace/vita');
    assert.equal(clientListHref('/workspace/other', 'vita'), '/workspace/vita');
    assert.notEqual(clientListHref('/workspace', 'vita'), '/workspace');
    assert.equal(clientListHref('/workspace', 'vita').includes('/clients'), false);
});

test('the tasks board keeps its own client filter', () => {
    assert.equal(clientListHref('/tasks', 'vita'), '/tasks?client=vita');
    assert.equal(activeClientId('/tasks', 'vita'), 'vita');
    assert.equal(activeClientId('/tasks', null), null);
});

const CLIENT = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

test('the open workspace client is the active row, including query strings the path ignores', () => {
    assert.equal(activeClientId(`/workspace/${CLIENT}`, null), CLIENT);
    assert.equal(activeClientId(`/workspace/${CLIENT}`, 'other'), CLIENT);
    assert.equal(activeClientId(`/workspace/${CLIENT.toUpperCase()}/setup`, null), CLIENT.toUpperCase());
    assert.equal(activeClientId('/dashboard', null), null);
    assert.equal(activeClientId('/workspace', null), null);
});

test('a static workspace page such as Campaign Activation is not a client', () => {
    assert.equal(activeClientId('/workspace/activation', null), null);
    assert.equal(activeClientId('/workspace/activation', CLIENT), null);
    assert.equal(activeClientId('/workspace/%E0%A4%A', null), null);
});

test('rows are at least 32px and active is distinct from hover', () => {
    const active = clientListRowClass(true);
    const idle = clientListRowClass(false);
    assert.match(active, /min-h-8/);
    assert.match(idle, /min-h-8/);
    assert.match(active, /bg-primary\/15/);
    assert.match(idle, /hover:bg-accent/);
    assert.equal(idle.includes('bg-primary/15'), false);
});

test('the client segment shows its own loading shell instead of leaving the list up', () => {
    const loading = readFileSync(new URL('../../app/(dashboard)/workspace/[id]/loading.tsx', import.meta.url), 'utf8');
    assert.match(loading, /Loading client/);
    assert.equal(loading.includes('Active Clients'), false);
    assert.equal(loading.includes('Loading client workspace'), false);
});
