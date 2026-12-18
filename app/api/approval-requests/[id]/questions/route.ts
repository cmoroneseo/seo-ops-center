import { createMockupQuestionCuration, createMockupQuestionPatch, createStaffMockupQuestionList } from '@/lib/approvals-v2/mockup-questions';

export const dynamic = 'force-dynamic';
export const GET = createStaffMockupQuestionList();
export const POST = createMockupQuestionCuration();
export const PATCH = createMockupQuestionPatch();
