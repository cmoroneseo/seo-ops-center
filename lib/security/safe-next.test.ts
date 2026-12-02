import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeNextPath } from './safe-next';

test('safe next preserves app paths, queries, and fragments verbatim', () => {
    for (const path of [
        '/', '/tasks', '/clients/123/tasks?x=1', '/clients/123/tasks#open', '/tasks?q=a%20b',
        '/tasks?q=100%25&url=https%3A%2F%2Fexample.test#open', '/update-password', '/' + 'a'.repeat(2047),
    ]) {
        assert.equal(safeNextPath(path), path);
    }
});

test('safe next rejects external destinations, unsafe encodings, and auth loops', () => {
    for (const path of [
        '', null, undefined, 'tasks', ' /tasks', '//evil.test', '///evil.test', '/\\evil.test', '\\\\evil.test',
        'https://evil.test', 'javascript:alert(1)', '/https://evil.test', '/https%3a%2f%2fevil.test',
        '/%2f%2fevil.test', '/%5cevil.test', '/%252f%252fevil.test', '/%0d%0aSet-Cookie:x',
        '/%2f%2fevil.test?invalid=%', '/\t/tasks', '/tasks\n', '/tasks?q=\u0000', '/tasks#\u007f',
        '/' + 'a'.repeat(2048), '/login', '/login?next=/tasks', '/Login/', '/signup', '/signup/child',
        '/auth/callback?next=/x', '/portal/login', '/forgot-password', '/tasks/../login', '/%256cogin',
    ]) {
        assert.equal(safeNextPath(path), '/dashboard', JSON.stringify(path));
    }
    assert.equal(safeNextPath('//evil.test', ''), '');
    assert.equal(safeNextPath(null, '/tasks'), '/tasks');
});
