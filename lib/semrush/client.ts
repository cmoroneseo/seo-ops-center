import 'server-only';

type KeyDiagnostics = {
    keyLength: number;
    hadWhitespace: boolean;
    hadWrappingQuotes: boolean;
};

type SemrushKeyCheck = KeyDiagnostics & (
    | { ok: true }
    | { ok: false; reason: 'missing_key' | 'unreachable' }
    | { ok: false; reason: 'invalid_key'; status: number; detail: string }
    | { ok: false; reason: 'unexpected_response'; status: number; contentType: string | null });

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
        echoes.add(value);
        if (value.isWellFormed()) echoes.add(encodeURIComponent(value));
    }
    echoes.add(`Apikey ${key}`);
    echoes.add(`Authorization: Apikey ${key}`);
    const pattern = [...echoes].sort((a, b) => b.length - a.length)
        .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|');
    return new RegExp(pattern, 'g');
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

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);

    try {
        const response = await fetchImpl('https://api.semrush.com/apis/v4/position-tracking/v1/seo/campaigns', {
            method: 'GET',
            headers: { Authorization: `Apikey ${key}`, Accept: 'application/json' },
            cache: 'no-store',
            redirect: 'manual',
            signal: controller.signal,
        });
        const echoes = keyEchoPattern(raw, key);
        const rejected = response.status === 401 || response.status === 403;
        if (rejected || response.status === 200) {
            const json = parseJson((await response.text()).trim());
            if (rejected) {
                const message = isObject(json) && isObject(json.error) ? json.error.message : undefined;
                const detail = typeof message === 'string' && message.trim() ? message : `HTTP ${response.status}`;
                return {
                    ok: false,
                    reason: 'invalid_key',
                    status: response.status,
                    detail: detail.replace(echoes, '[redacted]').slice(0, 200),
                    ...diagnostics,
                };
            }
            if (isObject(json) && isObject(json.meta) && json.meta.success === true) {
                return { ok: true, ...diagnostics };
            }
        } else {
            controller.abort();
        }

        const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim();
        return {
            ...diagnostics,
            ok: false,
            reason: 'unexpected_response',
            status: response.status,
            contentType: mediaType && /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/.test(mediaType)
                && mediaType.search(echoes) === -1 ? mediaType : null,
        };
    } catch {
        return { ok: false, reason: 'unreachable', ...diagnostics };
    } finally {
        clearTimeout(timeout);
    }
}
