import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryClients, filterDirectory, type DirectoryRow } from './client-directory';

const members = [
    { id: 'me', name: 'Lee Wong', email: 'lee@example.invalid' },
    { id: 'other', name: 'Sam Green' },
    { id: 'third', name: 'Sam Moss' },
];

function client(id: string, status: string | null, name: string | null, manager: string | null = null): DirectoryRow {
    return { id, name: 'Client ' + id, domain: id + '.invalid', status, tier: 2,
        engagement_model: 'Retainer', account_manager_name: name, account_manager_id: manager };
}

const clients = directoryClients([
    client('a', 'active', 'Former name', 'me'),
    client('b', 'pending', 'Lee'),
    client('c', 'onboarding', 'Sam'),
    client('d', 'paused', null),
    client('e', 'inactive', 'Lee Wong', 'other'),
    client('f', null, 'Lee Wong'),
], members, 'me');

test('current matches Classic, including legacy pending, without promoting missing statuses', () => {
    assert.deepEqual(filterDirectory(clients, '', 'Current', '', false).map(c => c.id), ['a', 'b', 'c']);
    assert.deepEqual(clients.map(c => c.status), ['Active', 'Onboarding', 'Onboarding', 'Paused', 'Cancelled', null]);
    assert.equal(filterDirectory(clients, '', 'All', '', false).length, 6);
});

test('explicit ownership wins, short names resolve only when unique, and filters intersect', () => {
    assert.equal(clients[0].manager, 'Lee Wong');
    assert.equal(clients[2].managerKey, 'name:sam');
    assert.equal(clients[4].manager, 'Sam Green');
    assert.deepEqual(filterDirectory(clients, '', 'Current', '', true).map(c => c.id), ['a', 'b']);
    assert.deepEqual(filterDirectory(clients, ' B.INVALID ', 'Current', 'me', true), [clients[1]]);
    assert.deepEqual(filterDirectory(clients, '', 'Cancelled', 'other', true), []);
    assert.deepEqual(filterDirectory(clients, '', 'Paused', 'name:unassigned', false), [clients[3]]);
    assert.deepEqual(filterDirectory(clients, 'lee wong', 'Active', '', false), [clients[0]]);
    assert.deepEqual(filterDirectory(clients, 'Former name', 'All', '', false), [clients[0]]);
    assert.deepEqual(filterDirectory(clients, '', 'All', 'missing', false), []);
});
