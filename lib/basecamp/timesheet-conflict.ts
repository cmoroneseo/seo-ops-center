export const BASECAMP_CONFLICT_PREFIX = 'Changed in Basecamp';
export const BASECAMP_CONFLICT_MESSAGE = `${BASECAMP_CONFLICT_PREFIX} — not overwritten`;

export function isBasecampConflict(error: string | null | undefined): boolean {
    return error?.startsWith(BASECAMP_CONFLICT_PREFIX) ?? false;
}
