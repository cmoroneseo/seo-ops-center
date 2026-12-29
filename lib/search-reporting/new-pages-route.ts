import { newPagePreviewEnabled } from './new-pages-config';
import type { NewPagesPayload } from './new-pages';
import type { loadNewPages } from './new-pages-load';
import type { TrackedPagesRouteDeps } from './tracked-pages-route';

function json(payload: NewPagesPayload | { error: string }, status = 200) {
    return Response.json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export function createNewPagesHandler(deps: Pick<TrackedPagesRouteDeps, 'authorize' | 'now'> & {
    load: typeof loadNewPages;
    env?: NodeJS.ProcessEnv;
}) {
    return async function GET(request: Request) {
        const auth = await deps.authorize(new URL(request.url).searchParams.get('clientId'));
        if (!auth.ok) return json({ error: 'Workspace unavailable' }, 404);
        const { clientId, organizationId } = auth;
        if (!newPagePreviewEnabled(clientId, deps.env)) return json({ enabled: false });
        try {
            const result = await deps.load({ organizationId, clientId, now: deps.now() });
            return json({ enabled: true, ...result });
        } catch {
            return json({ enabled: true, status: 'unavailable', reason: 'read_failed' });
        }
    };
}
