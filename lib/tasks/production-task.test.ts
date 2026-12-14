import test from 'node:test';
import assert from 'node:assert/strict';
import { productionTaskId } from './production-task';

test('two editors share a production task key only for the same organization, client and deliverable', async () => {
    const one = await productionTaskId('org', 'client', 'deliverable');
    assert.match(one, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(one, await productionTaskId('org', 'client', 'deliverable'));
    assert.notEqual(one, await productionTaskId('other', 'client', 'deliverable'));
    assert.notEqual(one, await productionTaskId('org', 'other', 'deliverable'));
    assert.notEqual(one, await productionTaskId('org', 'client', 'other'));
});
