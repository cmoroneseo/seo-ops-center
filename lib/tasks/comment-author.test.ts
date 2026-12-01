import assert from 'node:assert/strict';
import test from 'node:test';
import { commentAuthor } from './comment-author';

test('comment authors use the stored name and its first two word initials', () => {
    assert.deepEqual(commentAuthor({ authorId: 'ada', authorName: 'Bug Hunter QA 2' }, [
        { id: 'ada', name: 'Ada Lovelace' },
    ]), { label: 'Bug Hunter QA 2', initials: 'BH' });
});

test('comment authors fall back to the matching member when the stored name is missing', () => {
    assert.deepEqual(commentAuthor({ authorId: 'ada' }, [
        { id: 'other', name: 'Other Member' },
        { id: 'ada', name: 'Ada Lovelace' },
    ]), { label: 'Ada Lovelace', initials: 'AL' });
});

test('comment authors use the email local part or Team member when no name is available', () => {
    assert.deepEqual(commentAuthor({ authorId: 'ada' }, [
        { id: 'ada', name: 'ada@example.com' },
    ]), { label: 'ada', initials: 'A' });

    for (const authorName of ['', '  ']) {
        assert.deepEqual(commentAuthor({ authorId: 'missing', authorName }, []), {
            label: 'Team member', initials: 'TM',
        });
    }
});
