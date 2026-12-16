import test from 'node:test';
import assert from 'node:assert/strict';

import { parseSelectedClientId } from './recent-clients.ts';

const CLIENT = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

test('the saved selected client is kept when it is a client id', () => {
    assert.equal(parseSelectedClientId(CLIENT), CLIENT);
});

test('a saved page name such as "activation" is ignored so the selection recovers', () => {
    assert.equal(parseSelectedClientId('activation'), null);
    assert.equal(parseSelectedClientId(''), null);
    assert.equal(parseSelectedClientId(null), null);
});
