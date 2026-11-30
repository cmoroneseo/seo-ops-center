import assert from 'node:assert/strict';
import test from 'node:test';
import { draftDetailsPatch } from './draft-details';

const current = [{ prompt: 'Is the date right?' }, { prompt: 'Any photo notes?' }];

test('a title or date change does not resend unchanged questions', () => {
    assert.deepEqual(draftDetailsPatch({ title: 'New title', dueAt: '2026-12-05', questions: 'Is the date right?\nAny photo notes?\n' }, current), {
        title: 'New title', dueAt: new Date('2026-12-05').toISOString(),
    });
    assert.ok(!('questions' in draftDetailsPatch({ title: 'x', dueAt: '', questions: '  Is the date right?  \n\nAny photo notes?' }, current)));
});

test('changed, reordered, added or removed questions are sent', () => {
    for (const questions of ['Is the date right?', 'Any photo notes?\nIs the date right?', 'Is the date right?\nAny photo notes?\nNew?', 'Is the date right?\nAny photo notes now?', '']) {
        const patch = draftDetailsPatch({ title: 'x', dueAt: null, questions }, current);
        assert.deepEqual(patch.questions, questions.split('\n').map(line => line.trim()).filter(Boolean).map(prompt => ({ prompt })));
    }
    assert.equal(draftDetailsPatch({ title: 'x', dueAt: null, questions: '' }, []).questions, undefined);
});
