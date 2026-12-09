import assert from 'node:assert/strict';
import test from 'node:test';
import { createGscBackfillHandler } from './backfill-cron';

const summary = {
    properties: 1, filled: 1, remaining: 0, daysWritten: 14, rowsWritten: 0, quotaPaused: false, failed: 0,
};
const progress = {
    organizationId: 'org', clientId: 'client', status: 'pending', availableAt: '2026-05-01T00:00:00Z',
    cursorDate: null, daysDone: 0, daysTotal: 486,
};
const client = { clientId: 'client', status: 'pending', cursorDate: null, daysDone: 0, daysTotal: 486 };
const enabled = { GSC_HISTORY_ENABLED: 'true', GSC_HISTORY_V2_BACKFILL_ENABLED: 'true' };

function fakeCron(overrides: Partial<NonNullable<Parameters<typeof createGscBackfillHandler>[1]>> = {}) {
    const events: string[] = [];
    const budgets: number[] = [];
    const handler = createGscBackfillHandler(300, {
        env: enabled,
        cronAuthorized: () => true,
        runGscAiBackfill: async ({ budgetMs }) => {
            events.push('ai');
            budgets.push(budgetMs);
            return summary;
        },
        closeStaleGscBackfillLocks: async () => { events.push('close-stale'); },
        enqueueConnectedGscJobs: async () => { events.push('enqueue'); return 0; },
        gscBackfillLockIsHeld: async () => false,
        listGscV2BackfillProgress: async () => [progress],
        firstConnectedGscOrganizationId: async () => null,
        openGscBackfillLock: async () => { events.push('open'); return 'lock'; },
        runBackfillBatch: async chain => {
            assert.equal(chain, 0);
            events.push('batch');
            return {
                result: { imported: 12, failed: 0, skipped: 2, quotaPaused: false, disabled: false, notices: [] },
                progress: [progress], continueChain: true, elapsedMs: 0,
            };
        },
        continueBackfill: async (chain, id) => {
            assert.equal(chain, 0);
            assert.equal(id, 'lock');
            events.push('continue');
            return true;
        },
        finishGscBackfillLock: async () => { events.push('finish'); },
        ...overrides,
    });
    return { events, budgets, get: () => handler(new Request('https://app.example.test/api/cron/backfill-gsc-history')) };
}

test('AI backfill requires history and recognizes the emergency off switch independently of the web gate', async () => {
    for (const [env, events] of [
        [{ ...enabled, GSC_HISTORY_ENABLED: 'false' }, []],
        [{ ...enabled, GSC_AI_BACKFILL_ENABLED: 'false' }, ['close-stale', 'enqueue', 'open', 'batch', 'continue']],
    ] as const) {
        const fake = fakeCron({ env });
        const response = await fake.get();
        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).ai, { skipped: 'backfill_disabled' });
        assert.deepEqual(fake.events, events);
    }

    const fake = fakeCron({ env: { GSC_HISTORY_ENABLED: 'true', GSC_AI_SEARCH_ENABLED: 'false' } });
    assert.deepEqual(await (await fake.get()).json(), { skipped: true, reason: 'backfill_disabled', ai: summary });
    assert.deepEqual(fake.events, ['ai']);
    assert.deepEqual(fake.budgets, [200_000]);
});

test('AI runs when web is idle, already running, or has no organization to sync', async () => {
    const idle = fakeCron({ listGscV2BackfillProgress: async () => [] });
    assert.deepEqual(await (await idle.get()).json(), { skipped: true, reason: 'idle', clients: [], ai: summary });
    assert.deepEqual(idle.events, ['close-stale', 'enqueue', 'ai']);

    const locked = fakeCron({ gscBackfillLockIsHeld: async () => true });
    assert.deepEqual(await (await locked.get()).json(), { skipped: true, reason: 'already_running', ai: summary });
    assert.deepEqual(locked.events, ['close-stale', 'ai']);

    const disconnected = fakeCron({ listGscV2BackfillProgress: async () => [{ ...progress, organizationId: '' }] });
    assert.deepEqual(await (await disconnected.get()).json(), { skipped: true, reason: 'nothing_to_sync', ai: summary });
    assert.deepEqual(disconnected.events, ['close-stale', 'enqueue', 'ai']);
});

test('AI exceptions preserve the successful web response after the queue continues', async () => {
    const fake = fakeCron({ runGscAiBackfill: async () => {
        fake.events.push('ai');
        throw new Error('Private API error');
    } });
    const response = await fake.get();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        imported: 12, failed: 0, skipped: 2, quotaPaused: false, chain: 0, continued: true, clients: [client],
        ai: { skipped: 'backfill_failed' },
    });
    assert.deepEqual(fake.events, ['close-stale', 'enqueue', 'open', 'batch', 'continue', 'ai']);
});

test('the web lock is released on failure and the original 500 response is preserved', async () => {
    const fake = fakeCron({ runBackfillBatch: async () => { throw new Error('Web batch failure'); } });
    const response = await fake.get();
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Search performance backfill will retry on the next run.', ai: summary });
    assert.deepEqual(fake.events, ['close-stale', 'enqueue', 'open', 'finish', 'ai']);
});

test('AI uses the remaining runtime after reserving 20 seconds', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-04T12:00:00Z') });
    const withTime = fakeCron({ continueBackfill: async () => { t.mock.timers.tick(240_000); return true; } });
    assert.deepEqual((await (await withTime.get()).json()).ai, summary);
    assert.deepEqual(withTime.budgets, [40_000]);

    const withoutTime = fakeCron({ continueBackfill: async () => { t.mock.timers.tick(261_000); return true; } });
    assert.deepEqual((await (await withoutTime.get()).json()).ai, { skipped: 'insufficient_time' });
    assert.deepEqual(withoutTime.budgets, []);
});

test('unauthorized requests do not start web or AI work', async () => {
    const fake = fakeCron({ cronAuthorized: () => false });
    const response = await fake.get();
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Unauthorized' });
    assert.deepEqual(fake.events, []);
});
