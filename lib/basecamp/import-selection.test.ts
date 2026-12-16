import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importableTodos, taskCountLabel } from './import-selection.ts';

const todos = [
    { id: 1, completed: false },
    { id: 2, completed: false },
    { id: 3, completed: true },
];

test('select all never includes to-dos that were already imported or are completed', () => {
    assert.deepEqual(importableTodos(todos, new Set([2])).map(todo => todo.id), [1]);
    assert.deepEqual(importableTodos(todos, new Set()).map(todo => todo.id), [1, 2]);
});

test('a list whose open to-dos are all imported has nothing to select', () => {
    assert.deepEqual(importableTodos(todos, new Set([1, 2])), []);
});

test('the task count shows only when Basecamp reported one', () => {
    assert.equal(taskCountLabel(undefined), '');
    assert.equal(taskCountLabel(null), '');
    assert.equal(taskCountLabel(Number.NaN), '');
    assert.equal(taskCountLabel(0), '0 tasks');
    assert.equal(taskCountLabel(1), '1 task');
    assert.equal(taskCountLabel(9), '9 tasks');
});
