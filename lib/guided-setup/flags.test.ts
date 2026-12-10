import assert from 'node:assert/strict';
import test from 'node:test';
import { guidedSetupClientIds, guidedSetupEnabled, guidedSetupEnabledForClient } from './flags.ts';

const clientId = 'abcdef01-2345-4678-9abc-def012345678';
const otherId = '11111111-1111-4111-8111-111111111111';

test('guided setup requires the exact master flag and a matching allowlist entry', () => {
    for (const value of [undefined, 'false', 'TRUE', ' true ']) {
        const env = { GUIDED_SETUP_ENABLED: value, GUIDED_SETUP_CLIENT_IDS: clientId };
        assert.equal(guidedSetupEnabled(env), false);
        assert.equal(guidedSetupEnabledForClient(clientId, env), false);
    }

    for (const value of [undefined, '', ' , ', otherId, 'junk']) {
        const env = { GUIDED_SETUP_ENABLED: 'true', GUIDED_SETUP_CLIENT_IDS: value };
        assert.equal(guidedSetupEnabled(env), true);
        assert.equal(guidedSetupEnabledForClient(clientId, env), false);
    }

    const env = { GUIDED_SETUP_ENABLED: 'true', GUIDED_SETUP_CLIENT_IDS: ` junk, ${clientId.toUpperCase()}, , ${otherId} ` };
    assert.deepEqual(guidedSetupClientIds(env), [clientId, otherId]);
    assert.equal(guidedSetupEnabledForClient(clientId.toUpperCase(), env), true);
    assert.equal(guidedSetupEnabledForClient('junk', env), false);
});
