import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { STATIONS, validateBlocker, validateTransition } from './line.ts';

test('the station line accepts forward-one and back moves and requires notes for every forward skip', () => {
    for (const [fromIndex, from] of STATIONS.entries()) {
        for (const [toIndex, to] of STATIONS.entries()) {
            const distance = toIndex - fromIndex;
            if (distance === 0) {
                assert.deepEqual(validateTransition(from, to, 'Advance'), { ok: false, code: 'same_station' });
            } else if (distance > 1) {
                for (const note of [undefined, null, '', ' \t\n\u00a0\uFEFF']) {
                    assert.deepEqual(validateTransition(from, to, note), { ok: false, code: 'forward_skip_requires_note' });
                }
                fc.assert(fc.property(fc.string().filter(note => note.trim().length > 0), note => {
                    assert.equal(validateTransition(from, to, note).ok, true);
                }));
            } else {
                assert.equal(validateTransition(from, to).ok, true);
            }
        }
    }
});

test('TBD can start at every station and unknown values are rejected on either side', () => {
    for (const to of STATIONS) {
        assert.deepEqual(validateTransition(null, to), { ok: true, gateWarnings: [] });
    }
    fc.assert(fc.property(fc.string().filter(name => !STATIONS.some(station => station === name)), unknown => {
        assert.deepEqual(validateTransition(null, unknown), { ok: false, code: 'unknown_station' });
        assert.deepEqual(validateTransition(unknown, 'research'), { ok: false, code: 'unknown_station' });
    }));
});

test('moving forward across gate exits records failed and missing checks even on skips', () => {
    const failed = { gate: 'access_tracking_gate', ok: false, detail: 'GA4 access pending' } as const;
    assert.deepEqual(validateTransition('onboarding', 'research', null, [failed]), {
        ok: true,
        gateWarnings: [{ gate: failed.gate, status: 'failed', detail: failed.detail }],
    });
    assert.deepEqual(validateTransition('intake_build_sheet', 'execute_test', 'Resume planned work', [failed]), {
        ok: true,
        gateWarnings: [
            { gate: failed.gate, status: 'failed', detail: failed.detail },
            { gate: 'strategy_signoff_gate', status: 'not_checked' },
        ],
    });
    assert.deepEqual(validateTransition('strategy_build', 'execute_test', null, [
        { gate: 'strategy_signoff_gate', ok: true },
    ]), { ok: true, gateWarnings: [] });
    assert.deepEqual(validateTransition('execute_test', 'onboarding', null, [failed]), { ok: true, gateWarnings: [] });
    assert.deepEqual(validateTransition('intake_build_sheet', 'onboarding'), { ok: true, gateWarnings: [] });
});

test('blocker type and nonblank text are set or cleared as a pair', () => {
    assert.deepEqual(validateBlocker(null, null), { ok: true, value: { blockerType: null, blockerText: null } });
    for (const blockerType of ['us', 'client', 'access', 'tracking']) {
        assert.deepEqual(validateBlocker(blockerType, ' Pending '), {
            ok: true,
            value: { blockerType, blockerText: 'Pending' },
        });
    }
    for (const [type, value] of [['access', null], [null, 'Pending'], ['access', '\t\u00a0'], ['vendor', 'Pending']]) {
        assert.deepEqual(validateBlocker(type, value), { ok: false, code: 'invalid_blocker' });
    }
});
