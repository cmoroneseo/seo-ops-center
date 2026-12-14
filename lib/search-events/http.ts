import { isManualKind, type SearchEvent } from './model.ts';
import { SearchEventsUnavailable } from './store.ts';
import type { ManualEventInput } from './events.ts';

/**
 * /api/search-events: everyone in the agency can see the list. Owners, admins
 * and members can add, change and delete their agency's notes; viewers only
 * read. Google events cannot be changed here. Hidden unless the flag is on.
 */

export type SearchEventsAuth =
    | { ok: true; userId: string; organizationId: string; canEdit: boolean }
    | { ok: false; status: number; error: string };

export interface SearchEventsHttpDependencies {
    enabled(): boolean;
    authorize(organizationId: unknown): Promise<SearchEventsAuth>;
    list(organizationId: string): Promise<SearchEvent[] | null>;
    create(organizationId: string, userId: string, input: ManualEventInput, now: string): Promise<SearchEvent | null>;
    update(organizationId: string, id: string, input: ManualEventInput, now: string): Promise<SearchEvent | null>;
    remove(organizationId: string, id: string): Promise<boolean>;
    now(): Date;
}

const NOT_SET_UP = 'Search events are not set up yet.';
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
    return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function validDay(value: unknown): value is string {
    if (typeof value !== 'string' || !ISO_DAY.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseManualEvent(body: Record<string, unknown>): { ok: true; input: ManualEventInput } | { ok: false; error: string } {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) return { ok: false, error: 'Add a short name for the event.' };
    if (title.length > 200) return { ok: false, error: 'Keep the name under 200 characters.' };
    if (!isManualKind(body.kind)) return { ok: false, error: 'Pick what kind of event this is.' };
    if (!validDay(body.startDate)) return { ok: false, error: 'Add the day it started.' };
    const endDate = body.endDate === null || body.endDate === undefined || body.endDate === '' ? null : body.endDate;
    if (endDate !== null && !validDay(endDate)) return { ok: false, error: 'The end day is not a valid date.' };
    if (endDate !== null && endDate < body.startDate) return { ok: false, error: 'The end day must be on or after the start day.' };
    return { ok: true, input: { title, kind: body.kind, startDate: body.startDate, endDate } };
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
    try {
        const parsed = await request.json() as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

async function editor(deps: SearchEventsHttpDependencies, organizationId: unknown) {
    if (!deps.enabled()) return { error: json({ error: 'Not found' }, 404) };
    const auth = await deps.authorize(organizationId);
    if (!auth.ok) return { error: json({ error: auth.error }, auth.status) };
    if (!auth.canEdit) return { error: json({ error: 'Viewers cannot change search events.' }, 403) };
    return { auth };
}

async function guarded(run: () => Promise<Response>): Promise<Response> {
    try {
        return await run();
    } catch (error) {
        if (error instanceof SearchEventsUnavailable) return json({ error: NOT_SET_UP }, 503);
        return json({ error: error instanceof Error ? error.message : 'Something went wrong.' }, 500);
    }
}

export function createSearchEventsHandlers(deps: SearchEventsHttpDependencies) {
    return {
        async GET(request: Request): Promise<Response> {
            if (!deps.enabled()) return json({ enabled: false });
            const auth = await deps.authorize(new URL(request.url).searchParams.get('organizationId'));
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            return guarded(async () => {
                const events = await deps.list(auth.organizationId);
                if (events === null) return json({ enabled: true, ready: false, canEdit: false, events: [], message: NOT_SET_UP });
                return json({ enabled: true, ready: true, canEdit: auth.canEdit, events });
            });
        },

        async POST(request: Request): Promise<Response> {
            const payload = await body(request);
            if (!payload) return json({ error: 'Invalid JSON' }, 400);
            const gate = await editor(deps, payload.organizationId);
            if (gate.error) return gate.error;
            const parsed = parseManualEvent(payload);
            if (!parsed.ok) return json({ error: parsed.error }, 400);
            return guarded(async () => {
                const event = await deps.create(gate.auth.organizationId, gate.auth.userId, parsed.input, deps.now().toISOString());
                return json({ event }, 201);
            });
        },

        async PATCH(request: Request): Promise<Response> {
            const payload = await body(request);
            if (!payload) return json({ error: 'Invalid JSON' }, 400);
            const gate = await editor(deps, payload.organizationId);
            if (gate.error) return gate.error;
            if (typeof payload.id !== 'string' || !UUID.test(payload.id)) return json({ error: 'Missing event' }, 400);
            const parsed = parseManualEvent(payload);
            if (!parsed.ok) return json({ error: parsed.error }, 400);
            const id = payload.id;
            return guarded(async () => {
                const event = await deps.update(gate.auth.organizationId, id, parsed.input, deps.now().toISOString());
                if (!event) return json({ error: 'Only your team’s notes can be changed.' }, 404);
                return json({ event });
            });
        },

        async DELETE(request: Request): Promise<Response> {
            const params = new URL(request.url).searchParams;
            const gate = await editor(deps, params.get('organizationId'));
            if (gate.error) return gate.error;
            const id = params.get('id') ?? '';
            if (!UUID.test(id)) return json({ error: 'Missing event' }, 400);
            return guarded(async () => {
                const removed = await deps.remove(gate.auth.organizationId, id);
                if (!removed) return json({ error: 'Only your team’s notes can be deleted.' }, 404);
                return json({ ok: true });
            });
        },
    };
}
