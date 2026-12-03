import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

// Load the marker's React Server entry while testing the client in plain Node.
const require = createRequire(import.meta.url);
const serverOnlyEntry = pathToFileURL(require.resolve('server-only'));
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === 'server-only') {
            return nextResolve(new URL('./empty.js', serverOnlyEntry).href, context);
        }
        return nextResolve(specifier, context);
    },
});
let checkSemrushApiKey: typeof import('./client.ts').checkSemrushApiKey;
try {
    ({ checkSemrushApiKey } = require('./client.ts') as typeof import('./client.ts'));
} finally {
    hooks.deregister();
}

const key = 'synthetic-semrush-key';
const env = { SEMRUSH_API_KEY: key };

test('absent and blank keys skip the request', async () => {
    const fetchImpl = test.mock.fn<typeof fetch>();
    for (const value of [undefined, '', ' \t\n ']) {
        assert.deepEqual(await checkSemrushApiKey({ env: { SEMRUSH_API_KEY: value }, fetchImpl }), {
            ok: false, reason: 'missing_key',
        });
    }
    assert.equal(fetchImpl.mock.callCount(), 0);
});

test('the balance check sends exactly one uncached GET with a trimmed key', async () => {
    const fetchImpl = test.mock.fn<typeof fetch>(async (input, init) => {
        assert.ok(input instanceof URL);
        assert.equal(input.origin + input.pathname, 'https://www.semrush.com/users/countapiunits.html');
        assert.deepEqual([...input.searchParams.keys()], ['key']);
        assert.ok(input.searchParams.get('key') === key, 'the key is sent as the query parameter');
        assert.equal(init?.method, 'GET');
        assert.equal(init?.cache, 'no-store');
        assert.equal(init?.redirect, 'manual');
        assert.ok(init?.signal instanceof AbortSignal);
        return new Response('1');
    });
    assert.deepEqual(await checkSemrushApiKey({ env: { SEMRUSH_API_KEY: ` ${key} \n` }, fetchImpl }), {
        ok: true, unitsRemaining: 1,
    });
    assert.equal(fetchImpl.mock.callCount(), 1);
});

for (const [body, unitsRemaining] of [['1,000', 1000], ['10000', 10000], ['0', 0], ['  2,500\n', 2500]] as const) {
    test(`parses balance ${JSON.stringify(body)}`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(body);
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: true, unitsRemaining });
    });
}

for (const code of [70, 110, 120, 121, 122, 130, 402]) {
    test(`maps ERROR ${code} to invalid_key`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(`ERROR ${code} :: Key rejected`, { status: 403 });
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: false, reason: 'invalid_key' });
    });
}

test('treats ERROR 132 as a valid key with zero units', async () => {
    const fetchImpl: typeof fetch = async () => new Response('ERROR 132 :: API UNITS BALANCE IS ZERO');
    assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: true, unitsRemaining: 0 });
});

test('remaps network and abort errors to unreachable', async () => {
    for (const error of [new TypeError('Fetch failed'), new DOMException('Aborted', 'AbortError')]) {
        const fetchImpl: typeof fetch = async () => { throw error; };
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: false, reason: 'unreachable' });
    }
});

for (const [status, body] of [[500, 'Service error'], [302, 'ERROR 132 :: API UNITS BALANCE IS ZERO'], [200, 'garbage']] as const) {
    test(`rejects an unexpected response with HTTP ${status}`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(body, { status });
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: false, reason: 'unexpected_response' });
    });
}

test('the client contains no console logging', () => {
    const source = readFileSync(new URL('./client.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bconsole\s*[.[]/);
});
