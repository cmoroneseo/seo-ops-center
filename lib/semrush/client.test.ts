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

const campaignsUrl = 'https://api.semrush.com/apis/v4/position-tracking/v1/seo/campaigns';

function successResponse(campaigns: unknown[] = []) {
    return Response.json({ meta: { success: true, status_code: 200 }, data: { campaigns } });
}

test('sends one uncached GET with the normalized key in the authorization header', async () => {
    for (const [value, expected, hadWhitespace, hadWrappingQuotes] of [
        [` "${key}" \n`, key, true, true],
        [`' ${key} '`, key, false, true],
        [`“${key}”`, key, false, true],
        [`‘${key}’`, key, false, true],
        [`"'${key}'"`, `'${key}'`, false, true],
        [`${key}&extra=value`, `${key}&extra=value`, false, false],
    ] as const) {
        const fetchImpl = test.mock.fn<typeof fetch>(async () => successResponse());
        const result = await checkSemrushApiKey({ env: { SEMRUSH_API_KEY: value }, fetchImpl });
        assert.equal(fetchImpl.mock.callCount(), 1);
        const [input, init] = fetchImpl.mock.calls[0].arguments;
        const headers = new Headers(init?.headers);
        assert.ok(String(input) === campaignsUrl, 'the URL matches the endpoint without query parameters');
        assert.ok(headers.get('authorization') === `Apikey ${expected}`, 'the authorization uses the normalized key');
        assert.equal(headers.get('accept'), 'application/json');
        assert.equal(init?.method, 'GET');
        assert.equal(init?.cache, 'no-store');
        assert.equal(init?.redirect, 'manual');
        assert.ok(init?.signal instanceof AbortSignal);
        assert.deepEqual(result, { ok: true, keyLength: expected.length, hadWhitespace, hadWrappingQuotes });
    }
});

test('returns only key diagnostics when campaigns are present', async () => {
    const campaign = { title: 'Private campaign title', id: 'private-campaign-id' };
    const fetchImpl: typeof fetch = async () => successResponse([campaign]);
    const result = await checkSemrushApiKey({ env, fetchImpl });
    assert.deepEqual(result, { ok: true, ...diagnostics });
    assert.ok(!JSON.stringify(result).includes(campaign.title));
    assert.ok(!JSON.stringify(result).includes(campaign.id));
});

function rejectionResponse(status: number, message: string) {
    return new Response(JSON.stringify({
        meta: { success: false, status_code: status, request_id: 'synthetic-request-id' },
        error: { code: status, message, retryable: false },
    }) + '\n', { status, headers: { 'content-type': 'application/json; charset=UTF-8' } });
}

for (const [status, message] of [[401, 'Unauthorized'], [403, 'Forbidden']] as const) {
    test(`maps HTTP ${status} to a rejected key`, async () => {
        const fetchImpl: typeof fetch = async () => rejectionResponse(status, message);
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), {
            ok: false, reason: 'invalid_key', status, detail: message, ...diagnostics,
        });
    });
}

test('falls back to HTTP status when the rejection body cannot be parsed', async () => {
    const fetchImpl: typeof fetch = async () => new Response('Private error text', { status: 401 });
    assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), {
        ok: false, reason: 'invalid_key', status: 401, detail: 'HTTP 401', ...diagnostics,
    });
});

test('redacts each key form before capping a long rejection', async () => {
    const normalized = `${key}&suffix=value`;
    const trimmed = `“ ${normalized} ”`;
    const raw = ` ${trimmed}\n`;
    const forms = [raw, trimmed, normalized];
    const echoes = [...forms, ...forms.map(encodeURIComponent), normalized, `Authorization: Apikey ${normalized}`];
    const message = `${echoes.join(' / ')} / ${'x'.repeat(250)}`;
    const fetchImpl: typeof fetch = async () => rejectionResponse(401, message);
    const result = await checkSemrushApiKey({ env: { SEMRUSH_API_KEY: raw }, fetchImpl });
    assert.ok(!JSON.stringify(result).includes(key));
    const prefix = '[redacted] / '.repeat(echoes.length);
    assert.deepEqual(result, {
        ok: false, reason: 'invalid_key', status: 401,
        detail: prefix + 'x'.repeat(200 - prefix.length),
        keyLength: normalized.length, hadWhitespace: true, hadWrappingQuotes: true,
    });
});

test('remaps network and abort errors to unreachable', async () => {
    for (const error of [new TypeError(key), new DOMException(key, 'AbortError')]) {
        const fetchImpl: typeof fetch = async () => { throw error; };
        assert.deepEqual(await checkSemrushApiKey({ env, fetchImpl }), { ok: false, reason: 'unreachable', ...diagnostics });
    }
});

for (const [status, body, header, contentType] of [
    [500, 'Private service error', 'text/html; charset=utf-8', 'text/html'],
    [302, '{"meta":{"success":true}}', 'application/json', 'application/json'],
    [200, 'garbage', 'text/plain', 'text/plain'],
    [200, '{"meta":{"success":false}}', 'application/json', 'application/json'],
    [200, '{"meta":{"success":"true"}}', 'application/json', 'application/json'],
    [201, '{"meta":{"success":true}}', 'application/json', 'application/json'],
    [400, 'Private service error', `application/${key}`, null],
] as const) {
    test(`rejects an unexpected response with HTTP ${status}`, async () => {
        const fetchImpl: typeof fetch = async () => new Response(body, {
            status, headers: { 'content-type': header },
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
