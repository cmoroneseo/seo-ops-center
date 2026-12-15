import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskCountLabel } from './import-selection.ts';

test('the task count shows only when Basecamp reported one', () => {
    assert.equal(taskCountLabel(undefined), '');
    assert.equal(taskCountLabel(null), '');
    assert.equal(taskCountLabel(Number.NaN), '');
    assert.equal(taskCountLabel(0), '0 tasks');
    assert.equal(taskCountLabel(1), '1 task');
    assert.equal(taskCountLabel(9), '9 tasks');
});
