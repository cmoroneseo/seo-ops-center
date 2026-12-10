import { authenticateBotRequest, type BotKeyRecord } from '../bots/auth.ts';
import {
    domainErrors, parseStationMove, parseStationPatch, validateTransition,
    type StationDomainError,
} from './line.ts';
import type { StationScope, StationStore } from '../supabase/client-stations.ts';

type Method = 'GET' | 'POST' | 'PATCH';
type RouteContext = { params: Promise<{ id: string }> };
type Access = { ok: true; scope: StationScope; actor: string } | { ok: false; response: Response };
type Authorize = (request: Request, clientId: string, method: Method) => Promise<Access>;

type UserAccess =
    | { ok: true; clientId: string; organizationId: string; userId: string; actorName: string; role: string }
    | { ok: false; status: number; error: string };
type AuthorizeUser = (clientId: string) => Promise<UserAccess>;

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200) {
    return Response.json(body, { status, headers: NO_STORE });
}

function problem(status: number, code: string, error: string) {
    return json({ code, error }, status);
}

function invalid(code: StationDomainError) {
    return problem(400, code, domainErrors[code]);
}

const authCodes: Record<number, string> = {
    400: 'invalid_client_id',
    401: 'unauthorized',
    403: 'forbidden',
    404: 'client_not_found',
};

export function userStationAuthorization(member: AuthorizeUser, manager: AuthorizeUser): Authorize {
    return async (_request, clientId, method) => {
        const access = await (method === 'GET' ? member : manager)(clientId);
        if (!access.ok) {
            return { ok: false, response: problem(access.status, authCodes[access.status] ?? 'authorization_failed', access.error) };
        }
        if (method !== 'GET' && access.role === 'viewer') {
            return { ok: false, response: problem(403, 'forbidden', 'Forbidden') };
        }
        const { organizationId, clientId: authorizedClientId, actorName, userId } = access;
        const name = typeof actorName === 'string' && !actorName.includes('\0') ? actorName.trim() : '';
        return { ok: true, scope: { organizationId, clientId: authorizedClientId }, actor: name || userId };
    };
}

export function botStationAuthorization(
    verifyKey: (token: string) => Promise<BotKeyRecord | null>,
    findClient: (scope: StationScope) => Promise<boolean>,
): Authorize {
    return async (request, clientId) => {
        const auth = await authenticateBotRequest(request, verifyKey);
        if ('response' in auth) return { ok: false, response: auth.response };

        const scope = { organizationId: auth.key.organizationId, clientId };
        if (!await findClient(scope)) {
            return { ok: false, response: problem(403, 'forbidden', 'Client access denied.') };
        }
        return { ok: true, scope, actor: auth.key.name };
    };
}

const rpcDomainCodes: ReadonlySet<string> = new Set([
    'unknown_station', 'same_station', 'forward_skip_requires_note', 'invalid_blocker',
]);

function storeError(error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P0001'
        && 'message' in error && typeof error.message === 'string') {
        if (rpcDomainCodes.has(error.message)) return invalid(error.message as StationDomainError);
        if (error.message === 'station_changed') return problem(409, 'station_changed', 'The station changed. Reload and retry.');
        if (error.message === 'client_scope_mismatch') return problem(403, 'forbidden', 'Client access denied.');
    }
    return problem(500, 'station_request_failed', 'Could not complete the station request.');
}

export function createStationHandlers(deps: {
    enabled: () => boolean;
    authorize: Authorize;
    createStore: () => StationStore;
}) {
    function handler(method: Method) {
        return async (request: Request, { params }: RouteContext) => {
            if (!deps.enabled()) return new Response(null, { status: 404 });
            try {
                const access = await deps.authorize(request, (await params).id, method);
                if (!access.ok) return access.response;
                const { scope, actor } = access;

                if (method === 'GET') return json(await deps.createStore().read(scope));

                const body: unknown = await request.json().catch(() => null);
                if (method === 'PATCH') {
                    const input = parseStationPatch(body);
                    if (!input.ok) return invalid(input.code);
                    return json({ state: await deps.createStore().patch(scope, input.patch) });
                }

                const input = parseStationMove(body);
                if (!input.ok) return invalid(input.code);
                const store = deps.createStore();
                const fromStation = await store.currentStation(scope);
                const validation = validateTransition(fromStation, input.toStation, input.note, input.gateChecks);
                if (!validation.ok) return invalid(validation.code);

                return json(await store.move(scope, {
                    actor, fromStation, toStation: input.toStation, note: input.note, gateWarnings: validation.gateWarnings,
                }));
            } catch (error) {
                return storeError(error);
            }
        };
    }

    return { GET: handler('GET'), POST: handler('POST'), PATCH: handler('PATCH') };
}
