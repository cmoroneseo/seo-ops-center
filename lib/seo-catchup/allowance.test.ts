import assert from 'node:assert/strict';
import test from 'node:test';
import { roundHours } from '@/lib/hour-format';
import { allowanceFromLedger } from './allowance';
import type { CatchupLedger } from './ledger';

test('allowance hours round to two decimals before they reach the planner or toast', () => {
    const ledger = {
        balances: [{
            status: 'catching_up',
            allocation: { allowanceHours: 2.4399999999999995 },
        }],
    } as unknown as CatchupLedger;
    const allowance = allowanceFromLedger(ledger, '2026-12', '2026-12');
    assert.equal(allowance, 2.44);
    assert.equal(roundHours(3 + allowance), 5.44);
    assert.equal(String(roundHours(3 + 2.44)), '5.44');
});
