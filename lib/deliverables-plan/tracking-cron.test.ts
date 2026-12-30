import assert from 'node:assert/strict';
import { createRequire, Module } from 'node:module';
import test from 'node:test';
import { NextRequest } from 'next/server';

test('GET and POST authorize before checking the flag and only invoke the batch when enabled', async t => {
    const require = createRequire(import.meta.url);
    const calls: string[] = [];
    let authorized = false;
    let enabled = false;
    let failed = false;
    const mocks = {
        cronAuthorized: () => { calls.push('authorize'); return authorized; },
        deliverablesPlanEnabled: () => { calls.push('flag'); return enabled; },
        createAdminClient: () => {
            calls.push('admin');
            return { rpc: async (name: string) => {
                calls.push(name);
                return failed ? { error: { message: 'database error' } } : { data: 7, error: null };
            } };
        },
    };
    // Load the actual route with isolated dependencies, without credentials or network access.
    for (const path of ['../security/cron-auth', '../supabase/admin', './flag']) {
        const id = require.resolve(path);
        const previous = require.cache[id];
        const stub = new Module(id);
        stub.exports = mocks;
        stub.loaded = true;
        require.cache[id] = stub;
        t.after(() => {
            if (previous) require.cache[id] = previous;
            else delete require.cache[id];
        });
    }
    const route = require('../../app/api/cron/generate-deliverables-plan-pieces/route') as
        typeof import('../../app/api/cron/generate-deliverables-plan-pieces/route');
    for (const method of ['GET', 'POST'] as const) {
        const request = new NextRequest('https://example.test/api/cron/generate-deliverables-plan-pieces', { method });
        authorized = enabled = failed = false;
        const denied = await route[method](request);
        assert.equal(denied.status, 401);
        assert.deepEqual(calls.splice(0), ['authorize']);

        authorized = true;
        const skipped = await route[method](request);
        assert.equal(skipped.status, 200);
        assert.deepEqual(await skipped.json(), { ok: true, skipped: true, reason: 'disabled' });
        assert.deepEqual(calls.splice(0), ['authorize', 'flag']);

        enabled = true;
        const generated = await route[method](request);
        assert.equal(generated.status, 200);
        assert.deepEqual(await generated.json(), { ok: true, generated: 7 });
        assert.deepEqual(calls.splice(0), ['authorize', 'flag', 'admin', 'generate_active_deliverables_plan_pieces']);

        failed = true;
        const error = await route[method](request);
        assert.equal(error.status, 500);
        assert.deepEqual(await error.json(), { error: 'Internal error' });
        calls.length = 0;
    }
});
