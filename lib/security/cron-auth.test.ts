import assert from 'node:assert/strict';
import test from 'node:test';
import { cronAuthorized } from './cron-auth';

function request(authorization?: string) {
    return new Request('https://test.invalid/cron', {
        headers: authorization === undefined ? {} : { authorization },
    });
}

test('cron auth accepts only the exact bearer credential', t => {
    const originalEnv = process.env;
    t.after(() => { process.env = originalEnv; });
    process.env = Object.assign(Object.create(originalEnv), { CRON_SECRET: 'scheduler-fixture' });

    assert.equal(cronAuthorized(request('Bearer scheduler-fixture')), true);
    assert.equal(cronAuthorized(request('Bearer scheduler-fixturx')), false);
    assert.equal(cronAuthorized(request('Basic scheduler-fixture')), false);
    assert.equal(cronAuthorized(request('bearer scheduler-fixture')), false);
    assert.equal(cronAuthorized(request()), false);

    // These comparisons also fail the test if a length mismatch throws.
    assert.equal(cronAuthorized(request('Bearer shorter')), false);
    assert.equal(cronAuthorized(request('Bearer scheduler-fixture-extra')), false);
});

test('cron auth fails closed when the secret is missing or empty', t => {
    const originalEnv = process.env;
    t.after(() => { process.env = originalEnv; });

    process.env = Object.assign(Object.create(originalEnv), { CRON_SECRET: undefined });
    assert.equal(cronAuthorized(request('Bearer undefined')), false);
    assert.equal(cronAuthorized(request('Bearer scheduler-fixture')), false);

    process.env.CRON_SECRET = '';
    assert.equal(cronAuthorized(request('Bearer ')), false);
    assert.equal(cronAuthorized(request('Bearer scheduler-fixture')), false);
});
