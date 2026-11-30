import { isUuid, safePortalNext } from '@/lib/portal/access-policy';
import { UPDATE_PASSWORD_PATH } from './password-recovery';

interface AuthenticatedUser {
    id: string;
    email: string;
}

interface Dependencies {
    exchangeCode(code: string): Promise<AuthenticatedUser | null>;
    consumeInvite(token: string, user: AuthenticatedUser): Promise<boolean>;
    consumePortalInvite?(token: string, user: AuthenticatedUser): Promise<boolean>;
    selectPortalClient?(clientId: string, user: AuthenticatedUser): Promise<boolean>;
    appOrigin: string;
}

function safeNext(value: string | null) {
    return value && value.startsWith('/') && !value.startsWith('//') && !/[\\\t\r\n]/.test(value)
        ? value
        : '/dashboard';
}

function errorRedirect(origin: string, loginPath = '/login') {
    const url = new URL(loginPath, origin);
    url.searchParams.set('error', 'Could not authenticate user');
    return Response.redirect(url);
}

export function createAuthCallbackGet(dependencies: Dependencies) {
    return async function getAuthCallback(req: Request): Promise<Response> {
        const requestUrl = new URL(req.url);
        const params = requestUrl.searchParams;
        const code = params.get('code');
        const next = safeNext(params.get('next'));

        if (next === UPDATE_PASSWORD_PATH && !params.has('invite') && !params.has('portal_invite')) {
            if (code) await dependencies.exchangeCode(code).catch(() => null);
            // The form verifies the recovery session, or offers a new link if
            // exchange failed. Keep it on the origin that holds the PKCE cookies.
            return Response.redirect(new URL(next, requestUrl.origin));
        }

        if (!code) return errorRedirect(dependencies.appOrigin);

        const user = await dependencies.exchangeCode(code);
        if (!user?.id || !user.email) return errorRedirect(dependencies.appOrigin);

        const selectClient = async () => {
            const hint = params.get('portal_client');
            if (!hint) return true;
            return isUuid(hint) && Boolean(dependencies.selectPortalClient && await dependencies.selectPortalClient(hint, user));
        };
        const portalToken = params.get('portal_invite');
        if (portalToken) {
            const consumed = dependencies.consumePortalInvite
                ? await dependencies.consumePortalInvite(portalToken, user)
                : false;
            if (!consumed || !await selectClient()) return errorRedirect(dependencies.appOrigin, '/portal/login');
            return Response.redirect(new URL(safePortalNext(params.get('next')), dependencies.appOrigin));
        }

        const inviteToken = params.get('invite');
        if (inviteToken && !await dependencies.consumeInvite(inviteToken, user)) {
            return errorRedirect(dependencies.appOrigin);
        }

        if (next.startsWith('/portal') && !await selectClient()) return errorRedirect(dependencies.appOrigin, '/portal/login');
        const destination = next.startsWith('/portal')
            ? safePortalNext(next)
            : next;
        return Response.redirect(new URL(destination, dependencies.appOrigin));
    };
}
