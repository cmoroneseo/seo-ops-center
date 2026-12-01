import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { openBotTimerPrompt, openBotTimersOnDoneTask } from './open-bot-timer.ts';
import { timerAttemptFromRow } from '../timer/contracts.ts';

test('a done task with a paused bot timer asks Carlos to stop it and never stops it', () => {
    // Shaped like HRIG task d7557d8d: done Nov 24, technical-seo timer paused since Nov 20.
    const logs = [
        timerAttemptFromRow({ id: 'paused-bot', status: 'paused', bot_key_id: 'technical-seo', hours: 0.33, elapsed_seconds: 1184 }),
        timerAttemptFromRow({ id: 'human', status: 'logged', hours: 1 }),
    ];
    const open = openBotTimersOnDoneTask('done', logs);
    assert.deepEqual(open, ['paused-bot']);
    assert.equal(openBotTimerPrompt(logs, open), 'Task is done. Bot timer is still paused. Stop it?');
    assert.equal(logs[0].status, 'paused');
});

test('the prompt names a running bot timer and counts several', () => {
    const running = [{ id: 'a', status: 'in_progress' as const, botKeyId: 'k' }];
    assert.equal(openBotTimerPrompt(running, openBotTimersOnDoneTask('done', running)), 'Task is done. Bot timer is still running. Stop it?');
    const two = [...running, { id: 'b', status: 'paused' as const, botKeyId: 'k2' }];
    assert.equal(openBotTimerPrompt(two, openBotTimersOnDoneTask('done', two)), 'Task is done. 2 bot timers are still open. Stop them?');
});

test('only open bot timers on a done task are flagged', () => {
    const status = fc.constantFrom('in_progress', 'paused', 'logged', 'needs_review');
    const taskStatus = fc.constantFrom('todo', 'in_progress', 'blocked', 'done', null);
    const log = fc.record({ id: fc.uuid(), status, botKeyId: fc.option(fc.constant('bot'), { nil: undefined }) });
    fc.assert(fc.property(taskStatus, fc.array(log, { maxLength: 6 }), (task, logs) => {
        const open = openBotTimersOnDoneTask(task, logs);
        const expected = task === 'done'
            ? logs.filter(item => item.botKeyId && (item.status === 'paused' || item.status === 'in_progress')).map(item => item.id)
            : [];
        assert.deepEqual(open, expected);
        assert.equal(openBotTimerPrompt(logs, open) === null, open.length === 0);
    }), { seed: 20261201, numRuns: 200 });
});
