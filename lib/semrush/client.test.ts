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
const diagnostics = { keyLength: key.length, hadWhitespace: false, hadWrappingQuotes: false };


test('absent and blank keys skip the request', async () => {
    const fetchImpl = test.mock.fn<typeof fetch>();
    for (const value of [undefined, '', ' \t\n ', '"  "', '‘’']) {
        assert.deepEqual(await checkSemrushApiKey({ env: { SEMRUSH_API_KEY: value }, fetchImpl }), {
            ok: false, reason: 'missing_key', keyLength: 0,
            hadWhitespace: value === ' \t\n ',
            hadWrappingQuotes: value === '"  "' || value === '‘’',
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
        ok: true, unitsRemaining: 1, ...diagnostics, hadWhitespace: true,
    });
    assert.equal(fetchImpl.mock.callCount(), 1);
});

test('strips one matching wrapping quote pair and trims inside it', async () => {
    for (const [value, expected, hadWhitespace] of [
        [`"${key}"`, key, false],
        [`' ${key} '`, key, false],
        [`\uFEFF "${key}"\n`, key, true],
        [`“${key}”`, key, false],
        [`‘${key}’`, key, false],
        [`"'${key}'"`, `'${key}'`, false],
    ] as const) {
        const fetchImpl: typeof fetch = async (input) => {
            assert.ok(input instanceof URL);
            assert.ok(input.searchParams.get('key') === expected, 'the forwarded key has one pair removed');
            return new Response('1');
        };
        assert.deepEqual(await checkSemrushApiKey({ env: { SEMRUSH_API_KEY: value }, fetchImpl }), {
            ok: true, unitsRemaining: 1, keyLength: expected.length, hadWhitespace, hadWrappingQuotes: true,
        });
    }
});

test('encodes query delimiters inside the key', async () => {
    const value = `${key}&extra=value`;
    const fetchImpl: typeof fetch = async (input) => {
        assert.ok(input instanceof URL);
        assert.deepEqual([...input.searchParams.keys()], ['key']);
        assert.ok(input.searchParams.get('key') === value, 'the parameter decodes to the original key');
        assert.ok(input.search === `?key=${key}%26extra%3Dvalue`, 'the query encodes both delimiters');
        return new Response('1');
    };
    assert.deepEqual(await checkSemrushApiKey({ env: { SEMRUSH_API_KEY: value }, fetchImpl }), {
        ok: true, unitsRemaining: 1, ...diagnostics, keyLength: value.length,
    });
});

for (const [body, unitsRemaining] of [['1,000', 1000], ['10000', 10000], ['0', 0], ['  2,500\n', 2500]] as const) {
    test(`parses balance ${JSON.stringify(body)}`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(body);
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: true, unitsRemaining, ...diagnostics });
    });
}

for (const code of [70, 110, 120, 121, 122, 130, 402]) {
    test(`maps ERROR ${code} to invalid_key`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(`ERROR ${code} :: Key rejected`, { status: 403 });
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: false, reason: 'invalid_key', ...diagnostics });
    });
}

test('treats ERROR 132 as a valid key with zero units', async () => {
    const fetchImpl: typeof fetch = async () => new Response('ERROR 132 :: API UNITS BALANCE IS ZERO');
    assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: true, unitsRemaining: 0, ...diagnostics });
});

for (const errors of [
    [{ field: 'key', message: `invalid api key: ${key}` }],
    [{ field: 'key' }],
    [null, { message: `Invalid API key: ${key}` }],
]) {
    test('recognizes a JSON key error without returning the key', async () => {
        const fetchImpl: typeof fetch = async () => new Response(JSON.stringify({ errors }) + '\n', {
            status: 400,
            headers: { 'content-type': 'application/json' },
        });
        const result = await checkSemrushApiKey({ env, fetchImpl });
        assert.deepEqual(result, { ok: false, reason: 'invalid_key', ...diagnostics });
        assert.ok(!JSON.stringify(result).includes(key));
    });
}

for (const [body, unitsRemaining] of [
    ['1000', 1000],
    ['"1,000"', 1000],
    ['{"units":0}', 0],
    ['{"api_units":"1,000"}', 1000],
    ['\uFEFF{"apiUnits":1000}', 1000],
] as const) {
    test(`parses JSON balance ${body}`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(body, {
            headers: { 'content-type': 'application/json' },
        });
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: true, unitsRemaining, ...diagnostics });
    });
}

test('remaps network and abort errors to unreachable', async () => {
    for (const error of [new TypeError('Fetch failed'), new DOMException('Aborted', 'AbortError')]) {
        const fetchImpl: typeof fetch = async () => { throw error; };
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: false, reason: 'unreachable', ...diagnostics });
    }
});

for (const [status, body, header, contentType] of [
    [500, 'Service error', 'text/html; charset=utf-8', 'text/html'],
    [302, 'ERROR 132 :: API UNITS BALANCE IS ZERO', null, null],
    [200, 'garbage', 'text/plain', 'text/plain'],
    [400, '{"errors":[{"field":"account","message":"Unavailable"}]}', 'application/json', 'application/json'],
    [400, 'Service error', `application/${key}`, null],
] as const) {
    test(`rejects an unexpected response with HTTP ${status}`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(new TextEncoder().encode(body), {
            status,
            headers: header ? { 'content-type': header } : undefined,
        });
        const result = await checkSemrushApiKey({ env, fetchImpl });
        assert.deepEqual(result, { ok: false, reason: 'unexpected_response', status, contentType, ...diagnostics });
        assert.ok(!JSON.stringify(result).includes(body));
        assert.ok(!JSON.stringify(result).includes(key));
    });
}

test('the client contains no console logging', () => {
    const source = readFileSync(new URL('./client.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bconsole\s*[.[]/);
});
