import assert from 'node:assert/strict';
import test from 'node:test';
import { memberChipLabel } from './member-chip-label';

test('member chips show full names, email local parts, or the fallback label', () => {
    assert.equal(memberChipLabel('Bug Hunter'), 'Bug Hunter');
    assert.equal(memberChipLabel('Ada Lovelace'), 'Ada Lovelace');
    assert.equal(memberChipLabel('bug@example.com'), 'bug');
    assert.equal(memberChipLabel('Team member'), 'Team member');
    assert.equal(memberChipLabel(''), 'Team member');
    assert.equal(memberChipLabel('  '), 'Team member');
});
