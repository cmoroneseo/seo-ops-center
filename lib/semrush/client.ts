import 'server-only';

type KeyDiagnostics = {
    keyLength: number;
    hadWhitespace: boolean;
    hadWrappingQuotes: boolean;
};

type SemrushKeyCheck = KeyDiagnostics & (
    | { ok: true; unitsRemaining: number }
    | { ok: false; reason: 'missing_key' | 'unreachable' }
    | { ok: false; reason: 'invalid_key'; status: number; detail: string }
    | { ok: false; reason: 'unexpected_response'; status: number; contentType: string | null });

const keyErrorCodes = new Set(['70', '110', '120', '121', '122', '130', '402']);
const csvNumber = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;

function normalizeKey(raw: string) {
    const trimmed = raw.trim();
    const wrappingQuotes = /^(?:"[\s\S]*"|'[\s\S]*'|“[\s\S]*”|‘[\s\S]*’)$/.test(trimmed);
    const key = wrappingQuotes ? trimmed.slice(1, -1).trim() : trimmed;
    const diagnostics: KeyDiagnostics = {
        keyLength: key.length,
        hadWhitespace: raw !== trimmed,
        hadWrappingQuotes: wrappingQuotes,
    };
    return { key, diagnostics };
}

function keyEchoPattern(raw: string, key: string): RegExp {
    const echoes = new Set<string>();
    for (const value of [raw, raw.trim(), key]) {
        if (!value) continue;
        const params = new URLSearchParams({ key: value });
        // Read back the Unicode scalar value used on the wire before URI encoding it.
        const wireValue = params.get('key') ?? value;
        echoes.add(value);
        echoes.add(wireValue);
        echoes.add(encodeURIComponent(wireValue));
        echoes.add(params.toString().slice('key='.length));
    }
    const pattern = [...echoes].sort((a, b) => b.length - a.length)
        .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|');
    return new RegExp(pattern, 'g');
}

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
    const raw = env.SEMRUSH_API_KEY ?? '';
    const { key, diagnostics } = normalizeKey(raw);
    if (!key) return { ok: false, reason: 'missing_key', ...diagnostics };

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
        const echoes = keyEchoPattern(raw, key);
        const invalidKey = (reason: string): SemrushKeyCheck => ({
            ok: false,
            reason: 'invalid_key',
            status: response.status,
            detail: reason.replace(echoes, '[redacted]').slice(0, 200),
            ...diagnostics,
        });
        const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim();
        const unexpectedResponse = {
            ...diagnostics,
            ok: false,
            reason: 'unexpected_response',
            status: response.status,
            contentType: mediaType && /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/.test(mediaType)
                && mediaType.search(echoes) === -1 ? mediaType : null,
        } as const;
        if (response.status >= 300 && response.status < 400) {
            controller.abort();
            return unexpectedResponse;
        }

        const body = (await response.text()).trim(); // Also strips a leading UTF-8 BOM.
        const errorCode = /^ERROR (\d+)\s*::[^\r\n]*$/.exec(body)?.[1];
        if (errorCode === '132') return { ok: true, unitsRemaining: 0, ...diagnostics };
        if (errorCode && keyErrorCodes.has(errorCode)) return invalidKey(body);

        if (response.ok) {
            const unitsRemaining = parseUnits(body);
            if (unitsRemaining !== undefined) return { ok: true, unitsRemaining, ...diagnostics };
        }

        const json = parseJson(body);
        if (isObject(json) && Array.isArray(json.errors) && json.errors.some((entry: unknown) =>
            isObject(entry) && (entry.field === 'key'
                || (typeof entry.message === 'string' && /invalid api key/i.test(entry.message)))
        )) {
            const messages = json.errors.flatMap((entry: unknown) =>
                isObject(entry) && typeof entry.message === 'string' && entry.message.trim()
                    ? [entry.message] : []
            );
            return invalidKey(messages.join('; ') || `HTTP ${response.status}`);
        }

        if (response.ok) {
            const unitsRemaining = isObject(json)
                ? parseUnits(json.units) ?? parseUnits(json.api_units) ?? parseUnits(json.apiUnits)
                : parseUnits(json);
            if (unitsRemaining !== undefined) return { ok: true, unitsRemaining, ...diagnostics };
        }
        return unexpectedResponse;
    } catch {
        return { ok: false, reason: 'unreachable', ...diagnostics };
    } finally {
        clearTimeout(timeout);
    }
}
