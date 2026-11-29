import test, { type TestContext } from 'node:test';

interface KnownFailure {
    invariant: string;
    reason: string;
    matches: (error: unknown) => boolean;
}

export async function checkKnownFailure(
    meta: KnownFailure, fn: () => Promise<void> | void, diagnostic: (message: string) => void,
) {
    try {
        await fn();
    } catch (error) {
        if (!meta.matches(error)) throw error;
        diagnostic(`known failure ${meta.invariant} reproduced: ${meta.reason}`);
        return;
    }
    throw new Error(`known failure ${meta.invariant} no longer reproduces; the bug may be fixed, flip this to a normal test`);
}

export function knownFailure(name: string, meta: KnownFailure, fn: (t: TestContext) => Promise<void> | void) {
    return test(name, t => checkKnownFailure(meta, () => fn(t), message => t.diagnostic(message)));
}
