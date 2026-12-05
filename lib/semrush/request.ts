export type SemrushRequestErrorKind = 'rate_limit' | 'units';

export class SemrushRequestError extends Error {
    constructor(readonly status: number, readonly kind?: SemrushRequestErrorKind) {
        super('Semrush request failed.');
    }
}

const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 10_000;
const unitsMessage = /api units|unit balance|units balance|not enough units|insufficient units/i;

function retryDelay(header: string | null, now: number, attempt: number): number {
    const value = header?.trim() ?? '';
    const delay = /^\d+$/.test(value) ? Number(value) * 1000
        : /[a-z]/i.test(value) ? Date.parse(value) - now : NaN;
    return Math.min(MAX_WAIT_MS, Math.max(0, Number.isNaN(delay) ? 1000 * 2 ** attempt : delay));
}

function classify(status: number, body: string) {
    let error: { code?: unknown; message?: unknown; retryable?: unknown } | undefined;
    let plainTextUnits = false;
    try {
        error = JSON.parse(body)?.error;
    } catch {
        plainTextUnits = /\bERROR\s+132\b/i.test(body);
    }

    const units = status === 402 || plainTextUnits || ((status === 403 || status === 400) &&
        (error?.code === 132 || error?.code === '132' ||
            (typeof error?.message === 'string' && unitsMessage.test(error.message))));
    const kind = units ? 'units' : status === 429 ? 'rate_limit' : undefined;
    return { kind, retry: kind === 'rate_limit' && error?.retryable !== false } as const;
}

export function createSemrushGet({
    fetch: defaultFetch = (...args) => fetch(...args),
    sleep = ms => new Promise<void>(resolve => setTimeout(resolve, ms)),
    now = Date.now,
    concurrency = 2,
}: {
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    concurrency?: number;
} = {}) {
    let active = 0;
    let cooldownUntil = 0;
    const queue: (() => void)[] = [];

    return async function semrushGet(url: string, apiKey: string, request = defaultFetch): Promise<unknown> {
        for (let attempt = 0; ; attempt++) {
            if (active < concurrency) {
                active++;
            } else {
                await new Promise<void>(resolve => queue.push(resolve));
            }

            try {
                for (let remaining = cooldownUntil - now(); remaining > 0; remaining = cooldownUntil - now()) {
                    await sleep(remaining);
                }

                const response = await request(url, {
                    method: 'GET',
                    headers: { Authorization: `Apikey ${apiKey}`, Accept: 'application/json' },
                    cache: 'no-store',
                    redirect: 'error',
                    signal: AbortSignal.timeout(12_000),
                });

                if (response.ok) return await response.json().catch(() => null);
                if (response.status === 429) {
                    const receivedAt = now();
                    const delay = retryDelay(response.headers.get('Retry-After'), receivedAt, attempt);
                    cooldownUntil = Math.max(cooldownUntil, receivedAt + delay);
                }
                const body = await response.text().catch(() => '');
                const { kind, retry } = classify(response.status, body);
                if (!retry || attempt + 1 >= MAX_ATTEMPTS) throw new SemrushRequestError(response.status, kind);
            } catch (error) {
                if (error instanceof SemrushRequestError) throw error;
                throw new SemrushRequestError(502);
            } finally {
                // Hand the slot directly to the next waiter.
                const next = queue.shift();
                if (next) next();
                else active--;
            }
        }
    };
}

export default createSemrushGet();
