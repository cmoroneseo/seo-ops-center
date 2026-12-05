import assert from 'node:assert/strict';
import test from 'node:test';
import { createSemrushGet, SemrushRequestError } from './request';

const url = 'https://example.test/report';
const fakeKey = 'synthetic-test-value';
const start = Date.parse('2026-12-04T12:00:00Z');

function fixture(responses: Response[]) {
    let time = start;
    const sleeps: number[] = [];
    const calls: number[] = [];
    const get = createSemrushGet({
        fetch: async () => {
            calls.push(time - start);
            const response = responses.shift();
            assert.ok(response);
            return response;
        },
        now: () => time,
        sleep: async ms => { sleeps.push(ms); time += ms; },
    });
    return { get: () => get(url, fakeKey), calls, sleeps };
}

for (const [header, delay] of [
    [undefined, 1000],
    ['3', 3000],
    [new Date(start + 2000).toUTCString(), 2000],
    ['60', 10000],
] as const) {
    test(`429 retries after ${delay} ms with Retry-After ${header}`, async () => {
        const headers = header === undefined ? undefined : { 'Retry-After': header };
        const { get, calls, sleeps } = fixture([new Response(null, { status: 429, headers }), Response.json({ ok: true })]);
        assert.deepEqual(await get(), { ok: true });
        assert.deepEqual(calls, [0, delay]);
        assert.deepEqual(sleeps, [delay]);
    });
}

test('five requests share two slots and a 429 cools down queued calls', async () => {
    const pending: ((response: Response) => void)[] = [];
    const calls: number[] = [];
    let time = start;
    const get = createSemrushGet({
        concurrency: 2,
        fetch: () => new Promise(resolve => { calls.push(time - start); pending.push(resolve); }),
        now: () => time,
        sleep: async ms => { time += ms; },
    });
    const requests = Array.from({ length: 5 }, () => get(url, fakeKey));
    const flush = () => new Promise<void>(resolve => setImmediate(resolve));
    await flush();
    assert.deepEqual(calls, [0, 0]);

    pending.shift()!(new Response(null, { status: 429 }));
    await flush();
    assert.deepEqual(calls, [0, 0, 1000]);

    for (let i = 0; i < 5; i++) {
        assert.ok(pending.length > 0 && pending.length <= 2);
        pending.shift()!(Response.json(true));
        await flush();
    }
    assert.deepEqual(await Promise.all(requests), [true, true, true, true, true]);
    assert.deepEqual(calls, [0, 0, 1000, 1000, 1000, 1000]);
});

test('three 429s exhaust the retry budget', async () => {
    const { get, calls, sleeps } = fixture(Array.from({ length: 3 }, () => new Response(null, { status: 429 })));
    await assert.rejects(get(), { status: 429, kind: 'rate_limit' });
    assert.deepEqual(calls, [0, 1000, 3000]);
    assert.deepEqual(sleeps, [1000, 2000]);
});

for (const [status, body, kind] of [
    [403, { code: 132 }, 'units'],
    [400, { message: 'Insufficient units' }, 'units'],
    [403, 'ERROR 132', 'units'],
    [402, null, 'units'],
    [429, { retryable: false }, 'rate_limit'],
    [401, null, undefined],
    [403, null, undefined],
    [500, { retryable: true }, undefined],
] as const) {
    test(`does not retry HTTP ${status} (${kind ?? 'unclassified'})`, async () => {
        const response = typeof body === 'string' ? new Response(body, { status }) : Response.json({ error: body }, { status });
        const { get, calls, sleeps } = fixture([response]);
        await assert.rejects(get(), error => error instanceof SemrushRequestError && error.status === status && error.kind === kind);
        assert.deepEqual(calls, [0]);
        assert.deepEqual(sleeps, []);
    });
}

test('upstream bodies and fetch failures stay out of errors', async () => {
    const { get } = fixture([Response.json({ error: { message: fakeKey } }, { status: 500 })]);
    const failingGet = createSemrushGet({ fetch: async () => { throw new Error(fakeKey); } });
    for (const request of [get, () => failingGet(url, fakeKey)]) {
        await assert.rejects(request(), error => {
            assert.ok(error instanceof SemrushRequestError);
            assert.equal([String(error), error.stack, JSON.stringify(error)].some(value => value?.includes(fakeKey)), false);
            assert.equal(error.cause, undefined);
            return true;
        });
    }
});
