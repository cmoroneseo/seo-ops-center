import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeShipDate } from '@/lib/search-reporting/proof';
import { inclusiveDays, LOOKBACK_DAYS, rollingSpan } from '@/lib/search-reporting/range';
import { ptToday } from '@/lib/sync/months';
import { readAgencySummary } from './agency-summary';
import { aggregateLeads, leadWindows, type LeadsReport } from './leads';
import { configured, createWhatConvertsClient, utcMillis, type SyncWindow } from './client';
import { agencyOrg, syncEnabled } from './flags';
import { GHL_HOST } from './normalize';
import { createWhatConvertsStore, readSeoReport, readSeoSummary, MappingConflictError, MigrationMissingError, type Mapping, type Scope, type WhatConvertsStore } from './store';
import { syncMappedClients, syncProfile } from './sync';

type Auth = ({ ok: true } & Scope) | { ok: false; status: number; error: string };
interface RunDeps {
    env: NodeJS.ProcessEnv;
    store: () => WhatConvertsStore;
    fetchImpl?: typeof fetch;
}
interface RouteDeps extends RunDeps {
    member: (id: string) => Promise<Auth>;
    manager: (id: string) => Promise<Auth>;
}
type Context = { params: Promise<{ id: string }> };

function json(body: unknown, status = 200) {
    return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function failure(error: unknown) {
    if (error instanceof MigrationMissingError) return json({ error: error.message }, 503);
    if (error instanceof MappingConflictError) return json({ error: 'WhatConverts mapping conflict. Reload the mapping.' }, 409);
    return json({ error: 'WhatConverts is unavailable.' }, 500);
}

function mapping(body: Record<string, unknown>): Mapping | null {
    const { account_id: accountId, profile_id: profileId, host_aliases: aliases = [] } = body;
    if (Object.keys(body).some(key => !['account_id', 'profile_id', 'host_aliases'].includes(key)) ||
        typeof accountId !== 'number' || !Number.isSafeInteger(accountId) || accountId <= 0 ||
        typeof profileId !== 'number' || !Number.isSafeInteger(profileId) || profileId <= 0 ||
        !Array.isArray(aliases) || aliases.length > 100) return null;
    const hosts = new Set<string>();
    for (const value of aliases) {
        if (typeof value !== 'string') return null;
        const host = value.trim().toLowerCase().replace(/^www\./, '');
        if (host.length > 253 || host === GHL_HOST ||
            !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
        hosts.add(host);
    }
    return { accountId, profileId, hostAliases: [...hosts].sort() };
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
    try {
        const raw = await request.text();
        const value = raw.trim() ? JSON.parse(raw) : {};
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch { return null; }
}

function runDeps(deps: RunDeps) {
    // Leave 30s of the route's 300s for finishing storage and returning counts.
    const signal = AbortSignal.timeout(270_000);
    return { store: deps.store(), signal, api: createWhatConvertsClient({ env: deps.env, fetchImpl: deps.fetchImpl, signal }) };
}

export function createWhatConvertsHandlers(deps: RouteDeps) {
    function handler(method: 'GET' | 'PUT' | 'DELETE' | 'POST') {
        return async (request: Request, { params }: Context) => {
            try {
                const { id } = await params;
                const auth = await (method === 'GET' ? deps.member : deps.manager)(id);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const scope = { clientId: auth.clientId, organizationId: auth.organizationId };
                if (method === 'GET') {
                    // Delegated integration managers can also be members. A permission
                    // lookup failure must still allow the member to view the mapping.
                    const [profile, manager] = await Promise.all([
                        deps.store().get(scope), deps.manager(id).catch(() => null),
                    ]);
                    const canManageIntegrations = manager?.ok === true &&
                        manager.organizationId === scope.organizationId && manager.clientId === scope.clientId;
                    return json({ profile, canManageIntegrations });
                }
                const origin = request.headers.get('origin');
                if (origin && origin !== new URL(request.url).origin) return json({ error: 'Forbidden' }, 403);
                if (method === 'DELETE') {
                    await deps.store().remove(scope);
                    return json({ profile: null });
                }
                if (agencyOrg(deps.env) !== scope.organizationId) return json({ error: 'WhatConverts is unavailable for this organization.' }, 403);
                const body = await readBody(request);
                if (!body) return json({ error: 'Invalid request body.' }, 400);
                if (method === 'PUT') {
                    const parsed = mapping(body);
                    if (!parsed) return json({ error: 'Expected positive account_id and profile_id and optional host_aliases.' }, 400);
                    return json({ profile: await deps.store().save(scope, parsed) });
                }

                let window: SyncWindow | undefined;
                if (Object.keys(body).length) {
                    const { startDateIso, endDateIso } = body;
                    if (Object.keys(body).length !== 2 || typeof startDateIso !== 'string' || typeof endDateIso !== 'string' ||
                        !(utcMillis(startDateIso) < utcMillis(endDateIso)) || utcMillis(endDateIso) > Date.now() ||
                        utcMillis(startDateIso) % 1000 || utcMillis(endDateIso) % 1000) {
                        return json({ error: 'Supply startDateIso and endDateIso as ordered UTC timestamps through now, to the second.' }, 400);
                    }
                    window = { startDateIso, endDateIso };
                }
                if (!syncEnabled(deps.env, scope.organizationId) || !configured(deps.env)) {
                    return json({ error: 'WhatConverts sync is disabled or not configured.' }, 503);
                }
                const run = runDeps(deps);
                const profile = await run.store.get(scope);
                if (!profile) return json({ error: 'WhatConverts profile not mapped.' }, 404);
                const result = await syncProfile(run, profile, window);
                return json(result, result.status === 'ok' ? 200 : result.status === 'invalid_profile_410' ? 410 : 502);
            } catch (error) {
                return failure(error);
            }
        };
    }
    return { GET: handler('GET'), PUT: handler('PUT'), DELETE: handler('DELETE'), POST: handler('POST') };
}

export async function handleWhatConvertsCron(deps: RunDeps) {
    const org = agencyOrg(deps.env);
    if (!org || !syncEnabled(deps.env, org) || !configured(deps.env)) return json({ skipped: true });
    try {
        return json(await syncMappedClients(runDeps(deps), org));
    } catch (error) {
        return failure(error);
    }
}

interface LeadsDeps {
    member: (id: string) => Promise<({ ok: true; role: string } & Scope) | Extract<Auth, { ok: false }>>;
    manager: RouteDeps['manager'];
    connected: (organizationId: string) => boolean;
    db: () => SupabaseClient;
}

export function createLeadsHandler(deps: LeadsDeps) {
    return async function GET(request: Request, { params }: Context) {
        try {
            const { id } = await params;
            const auth = await deps.member(id);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const query = new URL(request.url).searchParams;
            const start = query.get('start');
            const end = query.get('end');
            const now = new Date();
            if (!start || !end || normalizeShipDate(start) !== start || normalizeShipDate(end) !== end ||
                start > end || end > now.toISOString().slice(0, 10) || inclusiveDays(start, end) > LOOKBACK_DAYS) {
                return json({ error: 'Expected an ordered calendar range of up to ' + LOOKBACK_DAYS + ' days through today.' }, 400);
            }
            const scope = { organizationId: auth.organizationId, clientId: auth.clientId };
            const connected = deps.connected(scope.organizationId);
            const summary = query.get('summary') === '1';
            const db = connected ? deps.db() : null;
            const [profile, manager] = await Promise.all([
                db ? createWhatConvertsStore(db).get(scope) : null,
                summary ? null : deps.manager(id).catch(() => null),
            ]);
            const windows = leadWindows({ start, end }, profile, ptToday(now));
            if (summary) {
                return json({ summary: db && profile && windows.isWindowCovered
                    ? await readSeoSummary(db, profile, start, windows.end) : null });
            }
            const { rows, tracked } = db && profile && windows.isWindowCovered
                ? await readSeoReport(db, profile, windows.isPriorWindowCovered ? windows.priorStart : start, windows.end)
                : { rows: [], tracked: new Set<string>() };
            return json({
                ...windows, ...aggregateLeads(rows, windows, tracked),
                connected, syncStatus: profile?.syncStatus ?? 'unmapped',
                lastSyncedAt: profile?.lastSyncedAt ?? null, lastError: profile?.lastError ?? null,
                syncedRanges: profile?.syncedRanges.map(({ startDateIso, endDateIso }) => ({ startDateIso, endDateIso })) ?? [],
                canManageIntegrations: manager?.ok === true && manager.organizationId === scope.organizationId &&
                    manager.clientId === scope.clientId,
                canTrackPages: !!auth.role && auth.role !== 'viewer',
            } satisfies LeadsReport);
        } catch (error) {
            return failure(error);
        }
    };
}

interface AgencySummaryDeps extends Pick<LeadsDeps, 'connected' | 'db'> {
    member: (id: string) => Promise<{ ok: true; organizationId: string } | Extract<Auth, { ok: false }>>;
}

export function createAgencySummaryHandler(deps: AgencySummaryDeps) {
    return async function GET(request: Request) {
        try {
            const query = new URL(request.url).searchParams;
            const id = query.get('organizationId')?.toLowerCase();
            if (!id || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) {
                return json({ error: 'Expected an organizationId UUID.' }, 400);
            }
            const auth = await deps.member(id);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const now = new Date();
            const today = now.toISOString().slice(0, 10);
            const days = query.get('days') ?? '28';
            const custom = query.has('start') || query.has('end');
            if (!['7', '28', '90'].includes(days) || (custom && query.has('days'))) {
                return json({ error: 'Use start and end or days of 7, 28 or 90.' }, 400);
            }
            const { start, end } = custom
                ? { start: query.get('start'), end: query.get('end') }
                : rollingSpan(today, Number(days));
            if (!start || !end || normalizeShipDate(start) !== start || normalizeShipDate(end) !== end ||
                start > end || end > today || inclusiveDays(start, end) > LOOKBACK_DAYS) {
                return json({ error: 'Expected an ordered calendar range of up to ' + LOOKBACK_DAYS + ' days through today.' }, 400);
            }
            const connected = deps.connected(auth.organizationId);
            // Disconnected organizations expose no mapping or sync metadata.
            const clients = connected ? await readAgencySummary(deps.db(), auth.organizationId, { start, end }, ptToday(now)) : {};
            return json({ start, end, connected, clients });
        } catch (error) {
            return failure(error);
        }
    };
}
