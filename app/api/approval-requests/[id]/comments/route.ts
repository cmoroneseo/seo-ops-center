import { createStaffComment, createStaffCommentList } from '@/lib/approvals-v2/comment-routes';

export const GET = createStaffCommentList();
export const POST = createStaffComment();
