export const BLUU_PILOT_CLIENT_ID = '5e1c4780-3461-4029-8b2e-7ab68bf202a7';

type Environment = Record<string, string | undefined>;

// Next.js only inlines statically referenced NEXT_PUBLIC_* names in browser code.
function environment(): Environment {
    return {
        NEXT_PUBLIC_SEO_CATCHUP_ENABLED: process.env.NEXT_PUBLIC_SEO_CATCHUP_ENABLED,
        NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS: process.env.NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS,
        SEO_CATCHUP_ENABLED: process.env.SEO_CATCHUP_ENABLED,
        SEO_CATCHUP_CLIENT_IDS: process.env.SEO_CATCHUP_CLIENT_IDS,
    };
}

export function isSeoCatchupEnabled(env: Environment = environment()): boolean {
    return (env.NEXT_PUBLIC_SEO_CATCHUP_ENABLED ?? env.SEO_CATCHUP_ENABLED) === 'true';
}

export function isSeoCatchupEnabledForClient(clientId: string, env: Environment = environment()): boolean {
    if (!isSeoCatchupEnabled(env)) return false;
    const ids = (env.NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS ?? env.SEO_CATCHUP_CLIENT_IDS ?? '').trim();
    return !ids || ids.split(',').some(id => id.trim().toLowerCase() === clientId.toLowerCase());
}
