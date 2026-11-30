export const UPDATE_PASSWORD_PATH = '/update-password';
export const MIN_PASSWORD_LENGTH = 6;

export async function requestPasswordReset(
    email: string,
    origin: string,
    send: (email: string, options: { redirectTo: string }) => PromiseLike<unknown>,
) {
    try {
        await send(email, { redirectTo: `${origin}/auth/callback?next=${UPDATE_PASSWORD_PATH}` });
    } catch {
        // Use the same confirmation for every result.
    }
    return 'If an account exists for that email, we sent a reset link';
}

export async function getPasswordRecoverySession(
    getClaims: () => PromiseLike<{
        data: { claims: { session_id: string; amr?: { method: string }[] } } | null;
        error: unknown;
    }>,
) {
    try {
        const { data, error } = await getClaims();
        if (!error && data?.claims.amr?.some(entry => entry.method === 'recovery')) {
            return data.claims.session_id;
        }
    } catch {
        // An unverifiable session cannot open the password form.
    }
    return null;
}
