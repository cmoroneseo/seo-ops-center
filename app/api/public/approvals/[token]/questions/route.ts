import { createPublicMockupQuestionList, createPublicMockupQuestionPatch, createPublicMockupQuestions } from '@/lib/approvals-v2/mockup-questions';

export const dynamic = 'force-dynamic';
export const GET = createPublicMockupQuestionList();
export const POST = createPublicMockupQuestions();
export const PATCH = createPublicMockupQuestionPatch();
