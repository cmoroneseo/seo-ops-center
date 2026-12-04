import type { TimeLogStatus } from '../types';

export function canEditTimeLog({
    role,
    currentUserId,
    entry,
}: {
    role: string | null | undefined;
    currentUserId: string | null | undefined;
    entry: { userId: string; isBot: boolean; status: TimeLogStatus };
}): boolean {
    if (!currentUserId || (entry.status !== 'logged' && entry.status !== 'needs_review')) return false;
    return role === 'owner' || role === 'admin'
        || (role === 'member' && entry.userId === currentUserId && !entry.isBot);
}
