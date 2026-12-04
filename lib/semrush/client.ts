import 'server-only';

type SemrushKeyCheck =
    | { ok: true; unitsRemaining: number }
    | { ok: false; reason: 'missing_key' | 'invalid_key' | 'unreachable' }
    | { ok: false; reason: 'unexpected_response'; status: number; contentType: string | null };

const keyErrorCodes = new Set(['70', '110', '120', '121', '122', '130', '402']);
const csvNumber = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;

function parseUnits(value: unknown): number | undefined {
    const units = typeof value === 'string' && csvNumber.test(value)
        ? Number(value.replace(/,/g, ''))
        : value;
    if (typeof units === 'number' && Number.isSafeInteger(units) && units >= 0) return units;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(body: string): unknown {
    try {
        return JSON.parse(body);
    } catch {
        return undefined;
    }
}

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
        const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim();
        const unexpectedResponse = {
            ok: false,
            reason: 'unexpected_response',
            status: response.status,
            contentType: mediaType && /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/.test(mediaType)
                && !mediaType.includes(key) ? mediaType : null,
        } as const;
        if (response.status >= 300 && response.status < 400) {
            controller.abort();
            return unexpectedResponse;
        }

        const body = (await response.text()).trim(); // Also strips a leading UTF-8 BOM.
        const errorCode = /^ERROR (\d+)\s*::[^\r\n]*$/.exec(body)?.[1];
        if (errorCode === '132') return { ok: true, unitsRemaining: 0 };
        if (errorCode && keyErrorCodes.has(errorCode)) return { ok: false, reason: 'invalid_key' };

        if (response.ok) {
            const unitsRemaining = parseUnits(body);
            if (unitsRemaining !== undefined) return { ok: true, unitsRemaining };
        }

        const json = parseJson(body);
        if (isObject(json) && Array.isArray(json.errors) && json.errors.some((entry: unknown) =>
            isObject(entry) && (entry.field === 'key'
                || (typeof entry.message === 'string' && /invalid api key/i.test(entry.message)))
        )) {
            return { ok: false, reason: 'invalid_key' };
        }

        if (response.ok) {
            const unitsRemaining = isObject(json)
                ? parseUnits(json.units) ?? parseUnits(json.api_units) ?? parseUnits(json.apiUnits)
                : parseUnits(json);
            if (unitsRemaining !== undefined) return { ok: true, unitsRemaining };
        }
        return unexpectedResponse;
    } catch {
        return { ok: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timeout);
    }
}
