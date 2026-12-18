import assert from 'node:assert/strict';
import test from 'node:test';
import { mockupReviewProgress } from './mockup-review-progress';

test('review progress counts visited pages and finished questions', () => {
  const questions = [
    { answer: null, addressed: false },
    { answer: { kind: 'answer' as const, body: 'Weekdays' }, addressed: false },
    { answer: { kind: 'remove' as const, body: null }, addressed: false },
    { answer: null, addressed: true },
  ];
  const mid = mockupReviewProgress({ pageCount: 3, visitedCount: 1, questions });
  assert.equal(mid.totalSteps, 7);
  assert.equal(mid.completedSteps, 4);
  assert.equal(mid.summary, '1 of 3 pages viewed · 3 of 4 questions answered');
  assert.equal(mid.complete, false);

  const done = mockupReviewProgress({
    pageCount: 3, visitedCount: 3,
    questions: questions.map(question => ({ ...question, answer: question.answer ?? { kind: 'answer' as const, body: 'Done' } })),
  });
  assert.equal(done.percent, 100);
  assert.equal(done.complete, true);
  assert.equal(done.summary, 'All 3 pages viewed · All 4 questions answered — ready to approve');
});

test('Not needed finishes a question and Undo puts it back on the review', () => {
  const open = [{ answer: null, addressed: false }];
  assert.equal(mockupReviewProgress({ pageCount: 1, visitedCount: 1, questions: open }).summary, '0 of 1 questions answered');
  const removed = [{ answer: { kind: 'remove' as const, body: null }, addressed: false }];
  assert.equal(mockupReviewProgress({ pageCount: 1, visitedCount: 1, questions: removed }).summary, 'All 1 questions answered — ready to approve');
  assert.equal(mockupReviewProgress({ pageCount: 1, visitedCount: 1, questions: open }).answeredCount, 0);
});

test('single-page and question-free reviews keep a short summary', () => {
  assert.equal(
    mockupReviewProgress({
      pageCount: 1, visitedCount: 1,
      questions: [{ answer: { kind: 'answer', body: 'Yes' } }, { answer: null }, { answer: null }, { answer: null }],
    }).summary,
    '1 of 4 questions answered',
  );
  assert.equal(mockupReviewProgress({ pageCount: 3, visitedCount: 2, questions: [] }).summary, '2 of 3 pages viewed');
  assert.equal(mockupReviewProgress({ pageCount: 3, visitedCount: 3, questions: [] }).summary, 'All 3 pages viewed');
});
