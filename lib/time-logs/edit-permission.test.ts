import assert from 'node:assert/strict';
import test from 'node:test';
import { canEditTimeLog } from './edit-permission.ts';
import type { TimeLogStatus } from '../types';

test('time log edit permissions match the role, ownership, and bot restrictions', () => {
    const cases = [
        ['owner', 'me', 'other', true, true],
        ['admin', 'me', 'other', true, true],
        ['member', 'me', 'me', false, true],
        ['member', 'me', 'other', false, false],
        ['member', 'me', 'me', true, false],
        ['viewer', 'me', 'me', false, false],
        ['unknown', 'me', 'me', false, false],
        [undefined, 'me', 'me', false, false],
        ['owner', '', 'me', false, false],
        ['admin', null, 'me', false, false],
    ] as const;
    for (const [role, currentUserId, userId, isBot, allowed] of cases) {
        assert.equal(canEditTimeLog({ role, currentUserId, entry: { userId, isBot, status: 'logged' } }), allowed,
            `${role}, ${currentUserId}, ${userId}, bot: ${isBot}`);
    }
});

test('open timers stay in their timer flows and capped timers follow the edit permissions', () => {
    const canEdit = (status: TimeLogStatus, role = 'owner') => canEditTimeLog({
        role, currentUserId: 'me', entry: { userId: 'me', isBot: true, status },
    });
    assert.equal(canEdit('paused'), false);
    assert.equal(canEdit('in_progress'), false);
    assert.equal(canEdit('needs_review'), true);
    assert.equal(canEdit('needs_review', 'member'), false);
});
