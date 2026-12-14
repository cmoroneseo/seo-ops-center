import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClientProject } from '../types';
import { directoryRows, type Summaries } from './directory';

const clients = ['B', 'A', 'C'].map((id) => ({ id, clientName: id })) as ClientProject[];
const data = {
    A: { openTasks: 0, health: 'Healthy', nextDueDate: null },
    B: { openTasks: 4, health: 'Critical', nextDueDate: '2026-12-30' },
} as Summaries;
test('directory sorts measured zero before missing data, keeps unknowns last and preserves input', () => {
    for (const asc of [true, false]) {
        assert.deepEqual(
            directoryRows(clients, data, null, 'openTasks', asc).map((c) => c.id),
            asc ? ['A', 'B', 'C'] : ['B', 'A', 'C'],
        );
        assert.equal(directoryRows(clients, data, null, 'nextDueDate', asc)[0].id, 'B');
    }
    assert.equal(clients[0].id, 'B');
    assert.deepEqual(
        directoryRows(clients, data, 'Healthy', 'health', true).map((c) => c.id),
        ['A'],
    );
    assert.equal(directoryRows(clients, undefined, null, 'health', true).length, 3);
});
