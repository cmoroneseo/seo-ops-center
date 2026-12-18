export interface ReviewProgressQuestion {
  answer?: { kind: 'answer' | 'remove'; body: string | null } | null;
  addressed?: boolean;
  addressedAt?: string | null;
  visibility?: string;
}

export interface MockupReviewProgress {
  pageCount: number;
  visitedCount: number;
  questionCount: number;
  answeredCount: number;
  totalSteps: number;
  completedSteps: number;
  percent: number;
  complete: boolean;
  summary: string;
}

function questionDone(question: ReviewProgressQuestion) {
  if (question.visibility === 'dismissed') return true;
  if (question.addressed === true || !!question.addressedAt) return true;
  return question.answer?.kind === 'answer' || question.answer?.kind === 'remove';
}

/** Whole-review progress: each visited page and each finished client question is one step. */
export function mockupReviewProgress(input: {
  pageCount: number;
  visitedCount: number;
  questions: readonly ReviewProgressQuestion[];
}): MockupReviewProgress {
  const pageCount = Math.max(0, input.pageCount);
  const visitedCount = Math.min(pageCount, Math.max(0, input.visitedCount));
  const questions = input.questions.filter(question => question.visibility !== 'dismissed');
  const questionCount = questions.length;
  const answeredCount = questions.filter(questionDone).length;
  const totalSteps = pageCount + questionCount;
  const completedSteps = visitedCount + answeredCount;
  const percent = totalSteps === 0 ? 100 : Math.round((completedSteps / totalSteps) * 100);
  const pagesDone = pageCount > 0 && visitedCount >= pageCount;
  const questionsDone = answeredCount >= questionCount;
  const complete = pagesDone && questionsDone;

  let summary: string;
  if (pageCount > 1 && questionCount > 0) {
    summary = complete
      ? `All ${pageCount} pages viewed · All ${questionCount} questions answered — ready to approve`
      : `${visitedCount} of ${pageCount} pages viewed · ${answeredCount} of ${questionCount} questions answered`;
  } else if (questionCount > 0) {
    summary = questionsDone
      ? `All ${questionCount} questions answered — ready to approve`
      : `${answeredCount} of ${questionCount} questions answered`;
  } else if (pageCount > 1) {
    summary = pagesDone ? `All ${pageCount} pages viewed` : `${visitedCount} of ${pageCount} pages viewed`;
  } else {
    summary = pagesDone ? 'Page viewed' : '0 of 1 pages viewed';
  }

  return {
    pageCount, visitedCount, questionCount, answeredCount,
    totalSteps, completedSteps, percent, complete, summary,
  };
}
