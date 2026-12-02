const origin = 'http://localhost';
const authPath = /^\/(?:login|signup|auth|portal\/login|forgot-password)(?:\/|$)/i;

const unsafeCharacters = /[\\\u0000-\u001f\u007f]/;

export function safeNextPath(value: string | null | undefined, fallback = '/dashboard'): string {
    if (!value || value.length > 2048 || value !== value.trim() || !value.startsWith('/')) return fallback;

    // Check the original and two decoded forms, including normalized dot segments.
    // Only the path is checked for scheme separators and auth routes.
    let candidate = value;
    for (let depth = 0; depth <= 2; depth++) {
        const path = candidate.split(/[?#]/, 1)[0];
        if (path.startsWith('//') || path.includes('://') || unsafeCharacters.test(candidate)) return fallback;

        const url = new URL(candidate, origin);
        if (url.origin !== origin || !url.pathname.startsWith('/') || url.pathname.startsWith('//') || authPath.test(url.pathname)) {
            return fallback;
        }
        if (depth === 2) break;

        let decoded: string;
        try {
            decoded = decodeURIComponent(candidate);
        } catch {
            // A literal percent or invalid UTF-8 must not hide encoded ASCII delimiters.
            decoded = candidate.replace(/%([0-7][0-9a-f])/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        }
        if (decoded === candidate) break;
        candidate = decoded;
    }
    return value;
}
