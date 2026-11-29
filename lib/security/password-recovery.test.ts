import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getPasswordRecoverySession, requestPasswordReset } from './password-recovery';

test('password reset requests use the callback and show the same confirmation for every outcome', async () => {
    for (const outcome of ['sent', 'error', 'throw'] as const) {
        const calls: unknown[] = [];
        const result = await requestPasswordReset('user@example.test', 'https://seo.test', async (email, options) => {
            calls.push([email, options]);
            if (outcome === 'throw') throw new Error('Network issue');
            return { error: outcome === 'error' ? new Error('Email not found') : null };
        });
        assert.deepEqual(calls, [['user@example.test', { redirectTo: 'https://seo.test/auth/callback?next=/update-password' }]]);
        assert.equal(result, 'If an account exists for that email, we sent a reset link');
    }
});

test('the password form requires verified recovery claims from the current session', async () => {
    const claims = { session_id: 'session-1', amr: [{ method: 'recovery' }] };
    assert.equal(await getPasswordRecoverySession(async () => ({ data: { claims }, error: null })), 'session-1');
    for (const data of [null, { claims: { session_id: 'session-2', amr: [{ method: 'password' }] } }]) {
        assert.equal(await getPasswordRecoverySession(async () => ({ data, error: null })), null);
    }
    assert.equal(await getPasswordRecoverySession(async () => ({ data: { claims }, error: new Error('Invalid JWT') })), null);
});
