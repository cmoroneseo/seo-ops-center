import type { SemrushProject } from './position-tracking-semrush-provider';

export function parseSemrushProjectId(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const cleaned = value.trim();
    // Semrush's project filter accepts a positive decimal project ID, not a campaign ID or URL.
    return /^[1-9]\d{0,15}$/.test(cleaned) ? cleaned : null;
}

export function semrushApiKeyForOrganization(organizationId: string, env: NodeJS.ProcessEnv): string | null {
    const configured = env.SEMRUSH_ORGANIZATION_ID?.trim().toLowerCase();
    if (!configured || configured !== organizationId.toLowerCase()) return null;
    const key = env.SEMRUSH_API_KEY?.trim();
    return key && !/[\s\r\n]/.test(key) ? key : null;
}

export type SemrushSettingsScope = { organizationId: string; clientId: string; userId: string };
type Authorization = ({ ok: true } & SemrushSettingsScope) | { ok: false; error: string; status: number };

export function createSemrushSettingsHandler(deps: {
    authorize: (clientId: string, assertedOrganizationId: string) => Promise<Authorization>;
    read: (scope: SemrushSettingsScope) => Promise<{ projectId: string | null; accountConfigured: boolean }>;
    listProjects: (scope: SemrushSettingsScope) => Promise<SemrushProject[] | null>;
    save: (scope: SemrushSettingsScope, projectId: string) => Promise<boolean>;
}) {
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
    function scope(client: unknown, team: unknown): { clientId: string; organizationId: string } | null {
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (typeof client !== 'string' || typeof team !== 'string' || !uuid.test(client) || !uuid.test(team)) return null;
        return { clientId: client, organizationId: team };
    }
    return {
        async GET(request: Request) {
            const url = new URL(request.url);
            const ids = scope(url.searchParams.get('client'), url.searchParams.get('team'));
            if (!ids) return json({ error: 'Choose a client.' }, 400);
            try {
                const access = await deps.authorize(ids.clientId, ids.organizationId);
                if (!access.ok) return json({ error: access.error }, access.status);
                const { organizationId, clientId, userId } = access;
                const authorized = { organizationId, clientId, userId };
                if (url.searchParams.get('list') === 'projects') {
                    try {
                        return json({ projects: await deps.listProjects(authorized) });
                    } catch {
                        return json({ projects: null });
                    }
                }
                const config = await deps.read(authorized);
                // Whitelist exactly the nonsecret fields even if the storage adapter grows later.
                return json({ projectId: config.projectId, accountConfigured: config.accountConfigured });
            } catch {
                return json({ error: 'Could not load Semrush settings.' }, 500);
            }
        },
        async PUT(request: Request) {
            const url = new URL(request.url);
            const origin = request.headers.get('origin');
            if (origin && origin !== url.origin) return json({ error: 'Forbidden.' }, 403);
            if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'Expected JSON.' }, 415);
            const body = await request.json().catch(() => null);
            const ids = scope(body?.client, body?.team);
            const projectId = parseSemrushProjectId(body?.projectId);
            if (!ids || !projectId) return json({ error: 'Enter the numeric ID of an existing Semrush project.' }, 400);
            if ('apiKey' in body || 'api_key' in body) return json({ error: 'API keys are configured on the server, not in this form.' }, 400);
            try {
                const access = await deps.authorize(ids.clientId, ids.organizationId);
                if (!access.ok) return json({ error: access.error }, access.status);
                const { organizationId, clientId, userId } = access;
                if (!await deps.save({ organizationId, clientId, userId }, projectId)) return json({ error: 'Could not save the Semrush project.' }, 500);
                return json({ projectId });
            } catch {
                return json({ error: 'Could not save the Semrush project.' }, 500);
            }
        },
    };
}
