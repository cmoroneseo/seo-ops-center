import type { GoogleAccess } from '../onboarding/google-access';
import { GUIDED_SETUP_STEPS, type GuidedSetupStepId, type guidedSetupProgress } from './steps';

export type GuidedSetupScope = { clientId: string; organizationId: string };
type Authorization = ({ ok: true } & GuidedSetupScope) | { ok: false; status: number; error: string };
type RouteContext = { params: Promise<{ id: string }> };
type Progress = ReturnType<typeof guidedSetupProgress>;

export type GuidedSetupAction =
    | { action: 'skip' | 'unskip'; step: GuidedSetupStepId }
    | { action: 'dismiss' };

export type GuidedSetupPreferences = {
    skippedSteps: GuidedSetupStepId[];
    dismissedAt: string | null;
};

export type GuidedSetupData = GuidedSetupPreferences & {
    enabled: true;
    progress: Progress;
    steps: Progress['steps'];
    googleAccess: GoogleAccess;
};

const NO_STORE = { 'Cache-Control': 'no-store' };

function parseAction(value: unknown): GuidedSetupAction | null {
    if (!value || typeof value !== 'object' || !('action' in value)) return null;
    if (value.action === 'dismiss') return { action: 'dismiss' };
    if (value.action !== 'skip' && value.action !== 'unskip') return null;

    const step = GUIDED_SETUP_STEPS.find(({ id }) => 'step' in value && id === value.step);
    return step ? { action: value.action, step: step.id } : null;
}

export function createGuidedSetupHandlers(deps: {
    enabledForClient: (id: string) => boolean;
    authorize: (id: string) => Promise<Authorization>;
    load: (scope: GuidedSetupScope) => Promise<GuidedSetupData>;
    save: (scope: GuidedSetupScope, action: GuidedSetupAction) => Promise<GuidedSetupPreferences>;
}) {
    async function authorized(
        { params }: RouteContext,
        error: string,
        run: (scope: GuidedSetupScope) => Promise<Response>,
    ) {
        const { id } = await params;
        if (!deps.enabledForClient(id)) return new Response(null, { status: 404, headers: NO_STORE });

        try {
            const access = await deps.authorize(id);
            if (!access.ok) {
                return Response.json({ error: access.error }, { status: access.status, headers: NO_STORE });
            }
            const { clientId, organizationId } = access;
            return await run({ clientId, organizationId });
        } catch {
            return Response.json({ error }, { status: 500, headers: NO_STORE });
        }
    }

    return {
        GET(_request: Request, context: RouteContext) {
            return authorized(context, 'Unable to load guided setup', async scope => (
                Response.json(await deps.load(scope), { headers: NO_STORE })
            ));
        },
        POST(request: Request, context: RouteContext) {
            return authorized(context, 'Unable to save guided setup progress', async scope => {
                const action = parseAction(await request.json().catch(() => null));
                if (!action) {
                    return Response.json({ error: 'Invalid guided setup action or step' }, { status: 400, headers: NO_STORE });
                }
                return Response.json(await deps.save(scope, action), { headers: NO_STORE });
            });
        },
    };
}
