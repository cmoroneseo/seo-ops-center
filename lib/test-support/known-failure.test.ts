import assert from 'node:assert/strict';
import test from 'node:test';
import { checkKnownFailure } from './known-failure';

test('knownFailure passes only the matching error and fails for an unexpected error or a fixed bug', async () => {
    const bug = new Error('specific bug');
    const unrelated = new Error('unrelated error');
    const meta = { invariant: 'example', reason: 'specific bug', matches: (error: unknown) => error === bug };
    const messages: string[] = [];
    const diagnostic = (message: string) => { messages.push(message); };

    await checkKnownFailure(meta, async () => { throw bug; }, diagnostic);
    await assert.rejects(checkKnownFailure(meta, () => { throw unrelated; }, diagnostic), error => error === unrelated);
    await assert.rejects(checkKnownFailure(meta, () => {}, diagnostic), {
        message: 'known failure example no longer reproduces; the bug may be fixed, flip this to a normal test',
    });
    assert.deepEqual(messages, ['known failure example reproduced: specific bug']);
});
