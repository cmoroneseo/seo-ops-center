import type { GoogleAccess } from '../onboarding/google-access';
import type { guidedSetupProgress } from './steps';

export type GuidedSetupScope = { clientId: string; organizationId: string };
type Authorization = ({ ok: true } & GuidedSetupScope) | { ok: false; status: number; error: string };
type RouteContext = { params: Promise<{ id: string }> };
type Progress = ReturnType<typeof guidedSetupProgress>;

export type GuidedSetupData = {
    enabled: true;
    progress: Progress;
    steps: Progress['steps'];
    googleAccess: GoogleAccess;
};

const NO_STORE = { 'Cache-Control': 'no-store' };

export function createGuidedSetupHandlers(deps: {
    enabledForClient: (id: string) => boolean;
    authorize: (id: string) => Promise<Authorization>;
    load: (scope: GuidedSetupScope) => Promise<GuidedSetupData>;
}) {
    return {
        async GET(_request: Request, { params }: RouteContext) {
            const { id } = await params;
            if (!deps.enabledForClient(id)) return new Response(null, { status: 404, headers: NO_STORE });

            try {
                const access = await deps.authorize(id);
                if (!access.ok) {
                    return Response.json({ error: access.error }, { status: access.status, headers: NO_STORE });
                }
                const { clientId, organizationId } = access;
                const data = await deps.load({ clientId, organizationId });
                return Response.json(data, { headers: NO_STORE });
            } catch {
                return Response.json({ error: 'Unable to load guided setup' }, { status: 500, headers: NO_STORE });
            }
        },
    };
}
