import test from 'node:test';
import assert from 'node:assert/strict';
import { taskClientIndex, clientSectionHref } from './work';

test('client switches preserve the review period without carrying another client’s record', () => {
    assert.equal(
        clientSectionHref('a', 'audit', 7, 'a&b'),
        '/workspace/a?tab=overview&studio=audit&days=7&record=a%26b',
    );
    assert.equal(clientSectionHref('c/b', 'audit', 7), '/workspace/c%2Fb?tab=overview&studio=audit&days=7');
    assert.equal(clientSectionHref('c', undefined, 7), '/workspace/c?tab=overview&days=7');
    assert.equal(clientSectionHref('c', undefined, 28), '/workspace/c');
});

test('ambiguous and unavailable task filters never select all clients or the first matching name', () => {
    const resolve = (filter: string | null) =>
        taskClientIndex(['a', 'b', 'c'], ['b', 'Shop', 'Shop'], filter);
    assert.equal(resolve('b'), 1);
    assert.equal(resolve('Shop'), null);
    assert.equal(resolve('missing'), null);
    assert.equal(resolve(null), -1);
    assert.equal(taskClientIndex(['a'], ['Shop'], 'Shop'), 0);
});
