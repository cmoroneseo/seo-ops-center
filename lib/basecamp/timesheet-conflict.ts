export const BASECAMP_CONFLICT_PREFIX = 'Changed in Basecamp';
export const BASECAMP_CONFLICT_MESSAGE = `${BASECAMP_CONFLICT_PREFIX} — not overwritten`;
export const BASECAMP_EDIT_CONFLICT_MESSAGE = 'Saved in SEO Ops. Basecamp was changed separately, so it was not overwritten.';

export function isBasecampConflict(error: string | null | undefined): boolean {
    return error?.startsWith(BASECAMP_CONFLICT_PREFIX) ?? false;
}
