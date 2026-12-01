const SOURCE_TIMEOUT_MS = 20_000;

export async function withTimeout<T>(
    load: (signal: AbortSignal) => Promise<T>,
    parentSignal: AbortSignal,
    timeoutMs = SOURCE_TIMEOUT_MS,
): Promise<T> {
    parentSignal.throwIfAborted();

    const timeout = new AbortController();
    const signal = AbortSignal.any([parentSignal, timeout.signal]);
    let onAbort: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
    });
    const timer = setTimeout(() => {
        timeout.abort(new DOMException('The source took too long to load.', 'TimeoutError'));
    }, timeoutMs);

    try {
        const result = await Promise.race([cancelled, Promise.resolve().then(() => {
            signal.throwIfAborted();
            return load(signal);
        })]);
        return result;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
    }
}
