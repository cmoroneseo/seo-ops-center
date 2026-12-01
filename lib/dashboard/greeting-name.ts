import type { CurrentMember } from '@/lib/hooks/useCurrentMember';

export function getGreetingName({ fullName, displayName, email }: Pick<CurrentMember, 'fullName' | 'displayName' | 'email'>): string | null {
    const name = fullName.trim();
    const display = displayName.trim();
    const localPart = email.split('@')[0];
    const fallback = display === 'Team' && !email ? '' : display;

    return (name || fallback).split(/\s+/)[0] || (localPart && !/\s/.test(localPart) ? localPart : null);
}
