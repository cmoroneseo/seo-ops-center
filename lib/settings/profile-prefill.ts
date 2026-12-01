/**
 * Settings → Profile Information.
 *
 * The team list reads `public.users` (full name and email). The profile card
 * has to use that same row, and fall back to the auth session while the
 * member list is still loading. Auth metadata often has no name even when
 * the profile row does, which is why an empty placeholder used to stick.
 */

export interface ProfileFieldValues {
    fullName: string;
    email: string;
}

export interface ProfilePrefillMember {
    fullName?: string | null;
    email?: string | null;
}

export interface ProfilePrefillAuth {
    email?: string | null;
    /** `user_metadata.full_name`, when it is a string. */
    fullName?: string | null;
    /** `user_metadata.name`, when it is a string. */
    name?: string | null;
}

export interface ProfilePrefillInput {
    /** The auth session has been read. Empty strings are a real signed-out result. */
    sessionReady: boolean;
    /** The organization member list has finished loading. */
    membersLoaded: boolean;
    /** The signed-in user's row from that list, or null when they are not in it yet. */
    member: ProfilePrefillMember | null;
    auth: ProfilePrefillAuth | null;
}

function clean(value: string | null | undefined): string {
    return typeof value === 'string' ? value.trim() : '';
}

function fromMember(member: ProfilePrefillMember | null): ProfileFieldValues | null {
    if (!member) return null;
    const fullName = clean(member.fullName);
    const email = clean(member.email);
    if (!fullName && !email) return null;
    return { fullName, email };
}

function fromAuth(auth: ProfilePrefillAuth | null): ProfileFieldValues | null {
    if (!auth) return null;
    const fullName = clean(auth.fullName) || clean(auth.name);
    const email = clean(auth.email);
    if (!fullName && !email) return null;
    return { fullName, email };
}

/**
 * Returns null while neither the session nor the profile row is ready, so the
 * form does not lock in blank fields. The email local-part is never treated
 * as a name.
 */
export function resolveProfilePrefill(input: ProfilePrefillInput): ProfileFieldValues | null {
    const member = fromMember(input.member);
    const auth = input.sessionReady ? fromAuth(input.auth) : null;
    if (!input.sessionReady && !member) return null;
    if (!input.membersLoaded) return member ?? auth;

    return {
        fullName: member?.fullName || auth?.fullName || '',
        email: member?.email || auth?.email || '',
    };
}

/**
 * A name the person has typed stays. Fields they have not touched pick up
 * the profile once it arrives, including when the first paint was blank.
 */
export function mergeProfilePrefill(
    current: ProfileFieldValues,
    incoming: ProfileFieldValues | null,
    dirty: { fullName: boolean },
): ProfileFieldValues {
    if (!incoming) return current;
    return {
        fullName: dirty.fullName ? current.fullName : incoming.fullName,
        email: incoming.email,
    };
}
