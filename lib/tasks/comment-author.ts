import { memberChipLabel } from './member-chip-label';

export function commentAuthor(
    { authorId, authorName }: { authorId?: string; authorName?: string | null },
    members: readonly { id: string; name: string }[],
) {
    const label = memberChipLabel(authorName?.trim() || members.find(member => member.id === authorId)?.name || '');
    const initials = label.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
    return { label, initials };
}
