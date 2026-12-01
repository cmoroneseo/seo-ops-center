import assert from 'node:assert/strict';
import test from 'node:test';
import { withTimeout } from './load-guard';

test('an optional source that never settles blocks the old load but settles with a timeout', async () => {
    const pending = new Promise<never>(() => {});
    const evidence = Promise.resolve([]);
    let oldLoadFinished = false;
    void Promise.allSettled([evidence, pending]).then(() => { oldLoadFinished = true; });

    let sourceSignal: AbortSignal | undefined;
    const [required, optional] = await Promise.allSettled([
        evidence,
        withTimeout(signal => {
            sourceSignal = signal;
            return pending;
        }, new AbortController().signal, 5),
    ]);

    assert.equal(oldLoadFinished, false);
    assert.deepEqual(required, { status: 'fulfilled', value: [] });
    assert.equal(optional.status, 'rejected');
    assert.equal(optional.reason.name, 'TimeoutError');
    assert.equal(sourceSignal?.aborted, true);
});

test('the guard preserves successful results and source errors', async () => {
    const signal = new AbortController().signal;
    assert.equal(await withTimeout(async () => 42, signal), 42);
    const error = new Error('source failed');
    await assert.rejects(withTimeout(() => { throw error; }, signal), error);
    await assert.rejects(withTimeout(async () => { throw error; }, signal), error);
});

test('cancelling the load releases a source that ignores cancellation', async () => {
    const controller = new AbortController();
    const result = withTimeout(() => new Promise<never>(() => {}), controller.signal);
    controller.abort();
    await assert.rejects(result, { name: 'AbortError' });
    await assert.rejects(withTimeout(() => assert.fail('source started after cancellation'), controller.signal), {
        name: 'AbortError',
    });
});
