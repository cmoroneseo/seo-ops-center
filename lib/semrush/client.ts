import 'server-only';

type SemrushKeyCheck =
    | { ok: true; unitsRemaining: number }
    | { ok: false; reason: 'missing_key' | 'invalid_key' | 'unreachable' | 'unexpected_response' };

const keyErrorCodes = new Set(['70', '110', '120', '121', '122', '130', '402']);

export async function checkSemrushApiKey({
    env = process.env,
    fetchImpl = globalThis.fetch,
}: {
    env?: Readonly<Record<string, string | undefined>>;
    fetchImpl?: typeof fetch;
} = {}): Promise<SemrushKeyCheck> {
    const key = env.SEMRUSH_API_KEY?.trim();
    if (!key) return { ok: false, reason: 'missing_key' };

    const url = new URL('https://www.semrush.com/users/countapiunits.html');
    url.searchParams.set('key', key);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);

    try {
        const response = await fetchImpl(url, {
            method: 'GET',
            cache: 'no-store',
            redirect: 'manual',
            signal: controller.signal,
        });
        if (response.status >= 300 && response.status < 400) {
            controller.abort();
            return { ok: false, reason: 'unexpected_response' };
        }

        const body = (await response.text()).trim();
        const errorCode = /^ERROR (\d+)\s*::[^\r\n]*$/.exec(body)?.[1];
        if (errorCode === '132') return { ok: true, unitsRemaining: 0 };
        if (errorCode && keyErrorCodes.has(errorCode)) return { ok: false, reason: 'invalid_key' };

        if (response.ok && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(body)) {
            const unitsRemaining = Number(body.replace(/,/g, ''));
            if (Number.isSafeInteger(unitsRemaining)) return { ok: true, unitsRemaining };
        }
        return { ok: false, reason: 'unexpected_response' };
    } catch {
        return { ok: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timeout);
    }
}
