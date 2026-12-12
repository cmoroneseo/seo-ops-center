/**
 * Basecamp 3 API client.
 *
 * Authentication: OAuth 2.0 Access Token
 * Requires environment variables:
 *   BASECAMP_ACCESS_TOKEN  — provisioned through the controlled operator secret path
 *   BASECAMP_ACCOUNT_ID    — e.g. 5338018 (from https://3.basecampapi.com/5338018)
 *
 * All calls are server-side only (API routes / Server Actions).
 * Never import this file in client components.
 *
 * Basecamp 3 URL patterns:
 *   - Projects:   /projects.json
 *   - Todolists:  /buckets/{projectId}/todosets/{todosetId}/todolists.json
 *   - Todos:      /buckets/{projectId}/todolists/{todolistId}/todos.json
 *   - Complete:   /buckets/{projectId}/todos/{todoId}/completion.json
 *   - Comments:   /buckets/{projectId}/recordings/{recordingId}/comments.json
 */

import type { ProviderTimesheetEntry } from './timesheet-entry';
import { nextPageUrl } from './pagination';
import {
    basecampStepPageItems,
    mergeBasecampTodoSteps,
    type BasecampTodoStep,
} from './todo-steps';

const BASE_URL = () => {
    const accountId = process.env.BASECAMP_ACCOUNT_ID;
    if (!accountId) throw new Error('BASECAMP_ACCOUNT_ID env var not set');
    return `https://3.basecampapi.com/${accountId}`;
};

/**
 * Basecamp record IDs are always positive integers. Interpolating an
 * unvalidated caller-supplied value into a request path is a request-forgery
 * risk, so coerce every ID through this guard before it reaches a URL — it
 * returns the canonical digit string or throws (callers already try/catch and
 * degrade to a null/false result).
 */
function safeId(value: number | string, label = 'id'): string {
    const s = String(value).trim();
    if (!/^\d+$/.test(s)) throw new Error(`Invalid Basecamp ${label}: ${s}`);
    return s;
}

let cachedAccessToken: string | null = null;

async function getAccessToken(): Promise<string> {
    if (cachedAccessToken) return cachedAccessToken;
    const token = process.env.BASECAMP_ACCESS_TOKEN;
    if (!token) throw new Error('BASECAMP_ACCESS_TOKEN env var not set');
    return token;
}

async function refreshAccessToken(signal?: AbortSignal | null): Promise<string> {
    const refreshToken = process.env.BASECAMP_REFRESH_TOKEN;
    const clientId = process.env.BASECAMP_CLIENT_ID;
    const clientSecret = process.env.BASECAMP_CLIENT_SECRET;
    if (!refreshToken || !clientId || !clientSecret) {
        throw new Error('Cannot refresh Basecamp token — BASECAMP_REFRESH_TOKEN, BASECAMP_CLIENT_ID, and BASECAMP_CLIENT_SECRET are all required');
    }
    const res = await fetch('https://launchpad.37signals.com/authorization/token', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            type: 'refresh',
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
        }),
    });
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`Basecamp token refresh failed (${res.status}): ${body}`);
    }
    const data = await res.json();
    cachedAccessToken = data.access_token;
    return data.access_token;
}

function buildHeaders(token: string): Record<string, string> {
    return {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'SEO Ops Center (seo@marketingempiregroup.com)',
    };
}

/**
 * Statuses that mean "your token is stale", so a refresh-and-retry is worth it.
 *
 * 401 is the documented one. 406 is empirical: measured 2026-08-25, the
 * timesheet CSV report (`/reports/timesheet.csv`) answers an expired token with
 * `406 text/html` and an empty body rather than 401. Without it here, a stale
 * token never triggers a refresh and the backfill fails with a misleading
 * "Basecamp timesheet report unavailable".
 */
const STALE_TOKEN_STATUSES = new Set([401, 406]);

/**
 * One Basecamp write. `path` is account-relative (`/buckets/...`).
 * Failures keep the status and a short body so the plan can show the raw error.
 * This does not retry. Callers decide what a failure means.
 */
export async function basecampWriteJson(
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    body?: Record<string, unknown> | null,
): Promise<{ ok: true; body: unknown; nextPath: string | null } | { ok: false; status: number; detail: string }> {
    if (!path.startsWith('/') || path.includes('://') || path.includes('..')) {
        return { ok: false, status: 400, detail: 'Invalid Basecamp path' };
    }
    try {
        const res = await basecampFetch(`${BASE_URL()}${path}`, {
            method,
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
        const text = await res.text();
        const nextPath = nextAccountPath(res.headers.get('Link'));
        if (!res.ok) return { ok: false, status: res.status, detail: text.slice(0, 500) };
        if (!text) return { ok: true, body: null, nextPath };
        try {
            return { ok: true, body: JSON.parse(text) as unknown, nextPath };
        } catch {
            return { ok: true, body: null, nextPath };
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : 'Basecamp request failed';
        const auth = /token|unauthorized|BASECAMP_/i.test(message);
        const detail = message
            .replace(/bearer\s+\S+/gi, 'bearer [redacted]')
            .replace(/access_token[=:]\S+/gi, 'access_token=[redacted]')
            .slice(0, 240);
        return { ok: false, status: auth ? 401 : 502, detail: auth ? 'Basecamp authorization failed' : detail };
    }
}

async function basecampFetch(url: string, init?: RequestInit): Promise<Response> {
    const token = await getAccessToken();
    const res = await fetch(url, { ...init, headers: { ...buildHeaders(token), ...init?.headers } });
    if (STALE_TOKEN_STATUSES.has(res.status)) {
        const freshToken = await refreshAccessToken(init?.signal);
        return fetch(url, { ...init, headers: { ...buildHeaders(freshToken), ...init?.headers } });
    }
    return res;
}


export interface BasecampProject {
    id: number;
    name: string;
    description: string;
    status: string;
}

export interface BasecampTodolist {
    id: number;
    title: string;
    name: string;
    todos_count: number;
}

export interface BasecampTodo {
    id: number;
    title: string;
    due_on: string | null;
    completed: boolean;
    url: string;
    app_url: string;
}

export interface BasecampTodoFull {
    id: number;
    title: string;
    due_on: string | null;
    completed: boolean;
    /** Present on completed to-dos; `created_at` is the moment it was checked off. */
    completion?: { created_at: string } | null;
    description: string;
    assignees: { id: number; name: string }[];
    app_url: string;
    /** Present when this recording accepts nested subtasks (to-dos and cards). */
    subtasks_count?: number;
    subtasks_url?: string;
    /**
     * Checklist steps embedded on the to-do. The import also lists
     * `/recordings/{id}/subtasks.json` and merges the two.
     */
    steps?: unknown;
}

export interface BasecampTodoCreateParams {
    content: string;
    dueOn?: string;
    description?: string;
    assigneePersonIds?: number[];
    completionSubscriberPersonIds?: number[];
}

/**
 * To-dos and cards accept subtasks when the payload includes `subtasks_count`
 * or `subtasks_url`. Absence of both means the recording does not say, so the
 * caller may still try. An explicit empty pair means nesting is unsupported.
 */
export function basecampSubtaskSupport(
    recording: object | null | undefined,
): boolean | undefined {
    if (!recording) return undefined;
    const row = recording as { subtasks_count?: unknown; subtasks_url?: unknown };
    const hasCount = 'subtasks_count' in recording;
    const hasUrl = 'subtasks_url' in recording;
    if (!hasCount && !hasUrl) return undefined;
    return typeof row.subtasks_count === 'number'
        || (typeof row.subtasks_url === 'string' && row.subtasks_url.length > 0);
}

/** Canonical create path: POST /recordings/{todoId}/subtasks.json */
export function basecampSubtaskCreatePath(parentTodoId: number | string): string {
    return `/recordings/${safeId(parentTodoId, 'parentTodoId')}/subtasks.json`;
}

interface BasecampTodoUpdateParams {
    content: string;
    description: string | null;
    dueOn: string | null;
    assigneePersonIds: readonly number[];
    completionSubscriberPersonIds: readonly number[];
}

/** Basecamp requires content and clears omitted fields on a to-do update. */
export function basecampTodoUpdateBody(params: BasecampTodoUpdateParams): Record<string, unknown> {
    return {
        content: params.content,
        description: params.description ?? '',
        due_on: params.dueOn,
        assignee_ids: [...params.assigneePersonIds],
        completion_subscriber_ids: [...params.completionSubscriberPersonIds],
    };
}

/**
 * Complete or uncomplete a step.
 * POST /subtasks/{id}/completion.json marks it done. DELETE on the same path reopens it.
 *
 * A to-do subtask is a `Kanban::Step`. bc3-api's subtasks section is the route
 * for that recording, including a step under a to-do. The card-table route
 * (`PUT /card_tables/steps/{id}/completions.json` with `completion` `on`/`off`)
 * speaks of cards and updates the same records; new calls use this path.
 * This is not the to-do completion path: a step id is not a to-do id.
 */
export function basecampSubtaskCompletionPath(stepId: number | string): string {
    return `/subtasks/${safeId(stepId, 'stepId')}/completion.json`;
}

/** POST or DELETE /buckets/{project}/todos/{id}/completion.json. */
export function basecampTodoCompletionPath(projectId: number | string, todoId: number | string): string {
    return `/buckets/${safeId(projectId, 'projectId')}/todos/${safeId(todoId, 'todoId')}/completion.json`;
}

export interface BasecampCompletionRequest {
    method: 'POST' | 'DELETE';
    path: string;
}

/**
 * Completion call for the recording a task stores.
 * `completed: true` marks it done. `false` reopens it.
 * A step does not take a project id: its route is account-scoped.
 */
export function basecampCompletionRequest(
    input:
        | { kind: 'step'; recordingId: number | string; completed: boolean }
        | { kind: 'todo'; projectId: number | string; recordingId: number | string; completed: boolean },
): BasecampCompletionRequest {
    if (input.kind === 'step') {
        return {
            method: input.completed ? 'POST' : 'DELETE',
            path: basecampSubtaskCompletionPath(input.recordingId),
        };
    }
    return {
        method: input.completed ? 'POST' : 'DELETE',
        path: basecampTodoCompletionPath(input.projectId, input.recordingId),
    };
}

/**
 * Reposition a to-do subtask among its siblings.
 * PUT /subtasks/{stepId}/position.json with `{ position }` (1-based).
 * To-do subtasks are `Kanban::Step` recordings. bc3-api's subtasks section is
 * the route for a step under a to-do; the card-table step routes speak of cards.
 */
export function basecampSubtaskPositionPath(stepId: number | string): string {
    return `/subtasks/${safeId(stepId, 'stepId')}/position.json`;
}

/** Any recording, including a to-do or a Kanban::Step. */
export function basecampRecordingPath(projectId: number | string, recordingId: number | string): string {
    return `/buckets/${safeId(projectId, 'projectId')}/recordings/${safeId(recordingId, 'recordingId')}.json`;
}

/**
 * Trash is recoverable for about 25 days.
 * PUT /buckets/{project}/recordings/{id}/status/trashed.json
 */
export function basecampTrashPath(projectId: number | string, recordingId: number | string): string {
    return `/buckets/${safeId(projectId, 'projectId')}/recordings/${safeId(recordingId, 'recordingId')}/status/trashed.json`;
}

/**
 * Turn a Basecamp next-page URL into the account-relative path `basecampWriteJson` accepts.
 * Anything that is not an https URL on 3.basecampapi.com is ignored.
 */
export function basecampAccountPath(url: string): string | null {
    const match = /^https:\/\/3\.basecampapi\.com\/\d+(\/[^?#]*)(\?[^#]*)?$/.exec(url.trim());
    if (!match) return null;
    const path = `${match[1]}${match[2] ?? ''}`;
    if (!path.startsWith('/') || path.includes('..') || path.includes('//')) return null;
    return path;
}

function nextAccountPath(linkHeader: string | null): string | null {
    if (!linkHeader) return null;
    const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
    if (!match) return null;
    return basecampAccountPath(match[1]);
}

/** Map SEO PM's camelCase task data to Basecamp's documented create fields. */
export function basecampTodoCreateBody(params: BasecampTodoCreateParams): Record<string, unknown> {
    const body: Record<string, unknown> = { content: params.content };
    if (params.dueOn) body.due_on = params.dueOn;
    if (params.description) body.description = params.description;
    if (params.assigneePersonIds?.length) body.assignee_ids = params.assigneePersonIds;
    if (params.completionSubscriberPersonIds?.length) {
        body.completion_subscriber_ids = params.completionSubscriberPersonIds;
    }
    return body;
}

/** Check if Basecamp credentials are configured */
export function isBasecampConfigured(): boolean {
    return !!(process.env.BASECAMP_ACCESS_TOKEN && process.env.BASECAMP_ACCOUNT_ID);
}

/**
 * Parse the `Link` header returned by Basecamp to find the next page URL.
 * Format: <https://...>; rel="next", <https://...>; rel="last"
 */
function parseNextLink(linkHeader: string | null): string | null {
    if (!linkHeader) return null;
    const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
    return match ? match[1] : null;
}

/** List ALL active Basecamp projects, following pagination automatically. */
export async function listBasecampProjects(): Promise<BasecampProject[]> {
    const all: BasecampProject[] = [];
    let url: string | null = `${BASE_URL()}/projects.json`;

    try {
        while (url) {
            const res = await basecampFetch(url);
            if (!res.ok) throw new Error(`Basecamp projects fetch failed: ${res.status}`);
            const page = await res.json() as BasecampProject[];
            all.push(...page);
            url = parseNextLink(res.headers.get('Link'));
        }
        return all.filter(p => p.status === 'active');
    } catch (err) {
        console.error('[Basecamp] listProjects error:', err);
        return all.filter(p => p.status === 'active'); // return whatever we got before failure
    }
}

/**
 * Fetch all todolists from a single todoset, following pagination.
 */
async function fetchTodolistsFromTodoset(projectId: number | string, todosetId: string): Promise<BasecampTodolist[]> {
    const results: BasecampTodolist[] = [];
    let url: string | null = `${BASE_URL()}/buckets/${projectId}/todosets/${todosetId}/todolists.json`;
    while (url) {
        const res = await basecampFetch(url);
        if (!res.ok) break;
        const page = await res.json() as BasecampTodolist[];
        results.push(...page);
        url = parseNextLink(res.headers.get('Link'));
    }
    return results;
}

/**
 * List all todolists for a project across ALL camps/todosets.
 * Basecamp projects can have multiple todosets (one per camp/group).
 * The dock lists every todoset — we fetch from all of them and combine.
 */
export async function listBasecampTodolists(projectId: number | string): Promise<BasecampTodolist[]> {
    try {
        const projectRes = await basecampFetch(`${BASE_URL()}/projects/${projectId}.json`);
        if (!projectRes.ok) throw new Error(`Basecamp project fetch failed: ${projectRes.status}`);
        const project = await projectRes.json() as { dock: Array<{ name: string; enabled: boolean; url: string }> };

        // Find ALL enabled todosets (one per camp — projects can have many)
        const todosetDocks = (project.dock ?? []).filter(d => d.name === 'todoset' && d.enabled);
        if (todosetDocks.length === 0) return [];

        // Step 2: fetch todolists from every todoset in parallel
        const perTodoset = await Promise.all(
            todosetDocks.map(dock => {
                const todosetId = dock.url.split('/todosets/')[1]?.replace('.json', '');
                return todosetId ? fetchTodolistsFromTodoset(projectId, todosetId) : Promise.resolve([]);
            }),
        );
        return perTodoset.flat();
    } catch (err) {
        console.error('[Basecamp] listTodolists error:', err);
        return [];
    }
}

/**
 * The URLs that together cover a todolist.
 *
 * Basecamp returns active and completed to-dos from two differently
 * parameterized requests to the same path, and never both from one. Exported
 * so the two-request rule is testable without a live account — the bug this
 * replaced filtered a single default response and could not, even in
 * principle, return a completed to-do.
 */
export function todoRequestUrls(base: string, includeCompleted: boolean): string[] {
    return includeCompleted ? [base, `${base}?completed=true`] : [base];
}

/** Merge to-do pages, keeping one entry per id. */
export function mergeTodosById<T extends { id: number | string }>(groups: T[][]): T[] {
    const byId = new Map<number | string, T>();
    for (const todo of groups.flat()) byId.set(todo.id, todo);
    return [...byId.values()];
}

/** Page through one todos.json URL, following Link headers. */
async function fetchTodoPages(startUrl: string): Promise<BasecampTodoFull[]> {
    const results: BasecampTodoFull[] = [];
    let url: string | null = startUrl;
    const seen = new Set<string>();
    while (url) {
        const res = await basecampFetch(url);
        if (!res.ok) break;
        results.push(...(await res.json() as BasecampTodoFull[]));
        url = nextPageUrl(res.headers.get('Link'), seen);
    }
    return results;
}

/**
 * Groups inside one todolist. A group is a section of that list, not a
 * sibling list in the to-do set. A failed read returns nothing so the
 * caller can still match the list id itself.
 */
export async function listBasecampTodolistGroups(
    projectId: number | string,
    todolistId: number | string,
): Promise<unknown[]> {
    try {
        const project = safeId(projectId, 'projectId');
        const list = safeId(todolistId, 'todolistId');
        const results: unknown[] = [];
        let url: string | null = `${BASE_URL()}/buckets/${project}/todolists/${list}/groups.json`;
        const seen = new Set<string>();
        while (url && !seen.has(url)) {
            seen.add(url);
            const res = await basecampFetch(url);
            if (!res.ok) return results;
            const page = await res.json() as unknown;
            if (Array.isArray(page)) results.push(...page);
            url = parseNextLink(res.headers.get('Link'));
        }
        return results;
    } catch {
        return [];
    }
}

/**
 * List todos for a todolist, following pagination. Excludes completed by default.
 *
 * Basecamp splits these across two responses from the same endpoint:
 * `todos.json` returns ONLY the active to-dos, and `?completed=true` returns
 * ONLY the completed ones. No parameter returns both, so including completed
 * work means asking twice and merging by id.
 *
 * This is worth stating plainly because the shape of the bug it caused was
 * invisible: filtering a single default response for completed to-dos always
 * yields nothing, since a completed to-do was never in that payload to begin
 * with. The filter looked correct and returned the wrong answer silently.
 */
export async function listBasecampTodos(
    projectId: number | string,
    todolistId: number | string,
    includeCompleted = false,
): Promise<BasecampTodoFull[]> {
    const base = `${BASE_URL()}/buckets/${projectId}/todolists/${todolistId}/todos.json`;
    try {
        const groups = await Promise.all(
            todoRequestUrls(base, includeCompleted).map(url => fetchTodoPages(url)),
        );
        const todos = mergeTodosById(groups);
        return includeCompleted ? todos : todos.filter(t => !t.completed);
    } catch (err) {
        console.error('[Basecamp] listTodos error:', err);
        return [];
    }
}

/** Create a todo in a Basecamp todolist. Returns the new todo's ID and app URL. */
export async function createBasecampTodo(
    projectId: number | string,
    todolistId: number | string,
    params: BasecampTodoCreateParams,
): Promise<{ id: number; appUrl: string; supportsSubtasks?: boolean } | null> {
    try {
        const body = basecampTodoCreateBody(params);

        const res = await basecampFetch(
            `${BASE_URL()}/buckets/${projectId}/todolists/${todolistId}/todos.json`,
            { method: 'POST', body: JSON.stringify(body) },
        );
        if (!res.ok) throw new Error(`Basecamp createTodo failed: ${res.status} ${await res.text()}`);
        const todo = await res.json() as BasecampTodo & { subtasks_count?: number; subtasks_url?: string };
        return { id: todo.id, appUrl: todo.app_url, supportsSubtasks: basecampSubtaskSupport(todo) };
    } catch (err) {
        console.error('[Basecamp] createTodo error:', err);
        return null;
    }
}

/** Read the parent checklist with HTTP status for reconcile and webhook retries. */
export async function readBasecampTodoSteps(
    projectId: number | string,
    todoId: number | string,
    { strict = true, signal }: { strict?: boolean; signal?: AbortSignal } = {},
): Promise<{ ok: true; steps: BasecampTodoStep[] } | { ok: false; status: number }> {
    safeId(projectId, 'projectId');
    const collected: unknown[] = [];
    const base = BASE_URL();
    let url: string | null = `${base}${basecampSubtaskCreatePath(todoId)}`;
    const seen = new Set<string>();
    while (url && !seen.has(url)) {
        seen.add(url);
        const res = await basecampFetch(url, { signal });
        if (!res.ok) {
            if (strict) return { ok: false, status: res.status };
            break;
        }
        collected.push(...basecampStepPageItems(await res.json(), strict));
        const next = nextPageUrl(res.headers.get('Link'), seen);
        url = next && next.startsWith(`${base}/`) && basecampAccountPath(next) ? next : null;
    }
    return { ok: true, steps: mergeBasecampTodoSteps([collected]) };
}

/** Imports can merge a partial checklist with steps embedded on the to-do. */
export async function listBasecampTodoSteps(
    projectId: number | string,
    todoId: number | string,
    { strict = false }: { strict?: boolean } = {},
): Promise<BasecampTodoStep[]> {
    try {
        const result = await readBasecampTodoSteps(projectId, todoId, { strict });
        if (!result.ok) throw new Error(`Basecamp listTodoSteps failed: ${result.status}`);
        return result.steps;
    } catch (err) {
        if (strict) throw err;
        return [];
    }
}

/** Payload for a newly created step. Existing steps use dedicated endpoints. */
export function basecampTodoStepCreateBody(title: string, dueOn?: string | null) {
    return { title, ...(dueOn ? { due_on: dueOn } : {}) };
}

/**
 * Create a nested subtask under a to-do.
 * The recordings route is account-scoped. `projectId` is still validated so a
 * bad id fails before the request, matching the other Basecamp writers.
 */
export async function createBasecampTodoStep(
    projectId: number | string,
    parentTodoId: number | string,
    title: string,
    dueOn?: string | null,
): Promise<{ id: number } | null> {
    try {
        safeId(projectId, 'projectId');
        const res = await basecampFetch(
            `${BASE_URL()}${basecampSubtaskCreatePath(parentTodoId)}`,
            { method: 'POST', body: JSON.stringify(basecampTodoStepCreateBody(title, dueOn)) },
        );
        if (!res.ok) throw new Error(`Basecamp createTodoStep failed: ${res.status} ${await res.text()}`);
        return await res.json() as { id: number };
    } catch (err) {
        console.error('[Basecamp] createTodoStep error:', err);
        return null;
    }
}

/** Read a to-do with its HTTP status so batch callers can stop on throttling. */
export async function readBasecampTodo(
    projectId: number | string,
    todoId: number | string,
    signal?: AbortSignal,
): Promise<{ ok: true; todo: BasecampTodoFull } | { ok: false; status: number }> {
    const res = await basecampFetch(
        `${BASE_URL()}/buckets/${safeId(projectId)}/todos/${safeId(todoId)}.json`,
        { signal },
    );
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, todo: await res.json() as BasecampTodoFull };
}

/** Fetch a single Basecamp todo (includes current assignees with their IDs). */
export async function getBasecampTodo(
    projectId: number | string,
    todoId: number | string,
): Promise<BasecampTodoFull | null> {
    try {
        const result = await readBasecampTodo(projectId, todoId);
        return result.ok ? result.todo : null;
    } catch {
        return null;
    }
}

/**
 * Add assignees to a Basecamp todo without removing existing ones.
 * Fetches current assignees first, merges, then PATCHes — so people assigned
 * directly in Basecamp (e.g. Mike) are never removed by SEO PM changes.
 */
export async function updateBasecampTodoAssignees(
    projectId: number | string,
    todoId: number | string,
    addPersonIds: number[],
): Promise<boolean> {
    try {
        // Fetch current todo to preserve assignees set directly in Basecamp
        const current = await getBasecampTodo(projectId, todoId);
        const existingIds = (current?.assignees ?? []).map(a => a.id);
        const merged = Array.from(new Set([...existingIds, ...addPersonIds]));

        const res = await basecampFetch(
            `${BASE_URL()}/buckets/${projectId}/todos/${todoId}.json`,
            { method: 'PATCH', body: JSON.stringify({ assignee_ids: merged }) },
        );
        return res.ok;
    } catch (err) {
        console.error('[Basecamp] updateTodoAssignees error:', err);
        return false;
    }
}

async function writeBasecampCompletion(request: BasecampCompletionRequest): Promise<boolean> {
    const res = await basecampFetch(`${BASE_URL()}${request.path}`, { method: request.method });
    return res.ok;
}

/** Mark a Basecamp todo as complete */
export async function completeBasecampTodo(
    projectId: number | string,
    todoId: number | string,
): Promise<boolean> {
    try {
        return await writeBasecampCompletion(basecampCompletionRequest({
            kind: 'todo',
            projectId,
            recordingId: todoId,
            completed: true,
        }));
    } catch (err) {
        console.error('[Basecamp] completeTodo error:', err);
        return false;
    }
}

/** Reopen (un-complete) a Basecamp todo */
export async function reopenBasecampTodo(
    projectId: number | string,
    todoId: number | string,
): Promise<boolean> {
    try {
        return await writeBasecampCompletion(basecampCompletionRequest({
            kind: 'todo',
            projectId,
            recordingId: todoId,
            completed: false,
        }));
    } catch (err) {
        console.error('[Basecamp] reopenTodo error:', err);
        return false;
    }
}

/** Mark a Basecamp step (to-do subtask) as complete. */
export async function completeBasecampStep(stepId: number | string): Promise<boolean> {
    try {
        return await writeBasecampCompletion(basecampCompletionRequest({
            kind: 'step',
            recordingId: stepId,
            completed: true,
        }));
    } catch (err) {
        console.error('[Basecamp] completeStep error:', err);
        return false;
    }
}

/** Reopen a Basecamp step (to-do subtask). */
export async function reopenBasecampStep(stepId: number | string): Promise<boolean> {
    try {
        return await writeBasecampCompletion(basecampCompletionRequest({
            kind: 'step',
            recordingId: stepId,
            completed: false,
        }));
    } catch (err) {
        console.error('[Basecamp] reopenStep error:', err);
        return false;
    }
}

/** Read recording metadata with its status for batch callers. */
export async function readBasecampRecording(
    projectId: number | string,
    recordingId: number | string,
    signal?: AbortSignal,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number }> {
    const res = await basecampFetch(
        `${BASE_URL()}${basecampRecordingPath(projectId, recordingId)}`,
        { signal },
    );
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, body: await res.json() };
}

/** Read one recording in a project. 404 and transport failures are null. */
export async function getBasecampRecording(
    projectId: number | string,
    recordingId: number | string,
): Promise<unknown | null> {
    try {
        const result = await readBasecampRecording(projectId, recordingId);
        return result.ok ? result.body : null;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// Timesheets — https://github.com/basecamp/bc-api/blob/master/sections/timesheets.md
// Entries attach to any timesheetable recording (a todo, or the project's own
// timesheet recording). Update/delete use flat /timesheet_entries/{id} routes.
// ---------------------------------------------------------------------------

export interface BasecampTimesheetEntry {
    id: number;
    date: string;
    hours: string;
    description: string;
    app_url: string;
    parent: { id: number; type: string };
    // Present on canonical single-entry reads; the push uses them to stamp a fingerprint.
    updated_at?: string;
    created_at?: string;
    bucket?: { id: number; name?: string };
    creator?: { id: number; name?: string };
    /**
     * The person the time belongs to. Distinct from `creator`, which is
     * whoever made the API call — for SEO PM's own push that is the single
     * shared OAuth account, not the teammate who logged the time.
     */
    person?: { id: number; name?: string };
}

/**
 * Read one timesheet entry as canonical provider state.
 *
 * The outbound push reads before updating and again after writing to stamp
 * the CSV fingerprint. 'missing' means Basecamp confirmed the entry is gone.
 * 'unavailable' means the read failed.
 */
export async function getBasecampTimesheetEntryState(
    projectId: number | string,
    entryId: number | string,
): Promise<ProviderTimesheetEntry | 'missing' | 'unavailable'> {
    let raw: BasecampTimesheetEntry | null = null;
    try {
        const eid = safeId(entryId, 'entryId');
        const res = await basecampFetch(`${BASE_URL()}/timesheet_entries/${eid}.json`);
        if (res.status === 404) return 'missing';
        if (res.ok) {
            raw = await res.json() as BasecampTimesheetEntry;
        } else if (res.status >= 500 || res.status === 429) {
            return 'unavailable';
        }
        if (!raw) {
            // Some accounts only expose the entry through the project collection.
            raw = await findProjectTimesheetEntry(projectId, entryId);
        }
    } catch (err) {
        console.error('[Basecamp] getTimesheetEntryState error:', err);
        return 'unavailable';
    }
    if (!raw) return 'missing';

    const bucketId = raw.bucket?.id ?? Number(projectId);
    // `person` is the person the time belongs to; `creator` is only whoever
    // made the call. They are identical for every entry logged in Basecamp
    // itself, but SEO PM's own push sets `person` to the member while `creator`
    // stays the one shared OAuth account — so keying on `creator` would both
    // misattribute the row and break fingerprint parity with the CSV, whose
    // `Person` column is the person.
    const attributed = raw.person ?? raw.creator;
    const creatorId = attributed?.id;
    if (!raw.parent?.id || !creatorId || !Number.isFinite(bucketId)) return 'unavailable';

    const hours = Number(raw.hours);
    return {
        id: String(raw.id),
        date: raw.date,
        // Basecamp sends hours as a string (`"2.0"`); the CSV path parses its
        // column the same way, which is what keeps `String(hours)` identical
        // on both sides of the fingerprint.
        hours: Number.isFinite(hours) ? hours : 0,
        description: raw.description ?? '',
        updatedAt: raw.updated_at ?? '',
        bucketId: String(bucketId),
        parentId: String(raw.parent.id),
        parentType: raw.parent.type,
        creatorId: String(creatorId),
        personName: attributed?.name ?? '',
        bucketName: raw.bucket?.name ?? '',
        createdAt: raw.created_at ?? '',
    };
}

/** Fetch a project's timesheet availability. */
export async function getBasecampProjectTimesheetEnabled(projectId: number | string): Promise<boolean | null> {
    try {
        const pid = safeId(projectId, 'projectId');
        const res = await basecampFetch(`${BASE_URL()}/projects/${pid}.json`);
        if (!res.ok) return null;
        const project = await res.json() as { timesheet_enabled?: boolean };
        return project.timesheet_enabled ?? false;
    } catch (err) {
        console.error('[Basecamp] getProjectTimesheetEnabled error:', err);
        return null;
    }
}

/**
 * Find the recording ID of a project's own timesheet, for logging time at the
 * project level (not attached to a todo). The timesheet doesn't appear in the
 * project's dock — the documented way to find it is via existing entries whose
 * parent type is "Timesheet". Returns null if it can't be determined yet
 * (e.g. the Basecamp timesheet has no project-level entries).
 */
export async function findProjectTimesheetRecordingId(projectId: number | string): Promise<number | null> {
    try {
        const pid = safeId(projectId, 'projectId');
        // Some Basecamp accounts do expose the timesheet in the dock — check first.
        const projectRes = await basecampFetch(`${BASE_URL()}/projects/${pid}.json`);
        if (projectRes.ok) {
            const project = await projectRes.json() as { dock?: Array<{ id: number; name: string; enabled: boolean }> };
            const timesheetDock = (project.dock ?? []).find(d => d.name === 'timesheet' && d.enabled);
            if (timesheetDock) return timesheetDock.id;
        }

        let url: string | null = `${BASE_URL()}/projects/${pid}/timesheet.json`;
        const seen = new Set<string>();
        while (url) {
            seen.add(url);
            const res = await basecampFetch(url);
            if (!res.ok) return null;
            const page = await res.json() as BasecampTimesheetEntry[];
            const projectLevel = page.find(e => e.parent?.type === 'Timesheet');
            if (projectLevel) return projectLevel.parent.id;
            url = nextPageUrl(res.headers.get('Link'), seen);
        }
        return null;
    } catch (err) {
        console.error('[Basecamp] findProjectTimesheetRecordingId error:', err);
        return null;
    }
}

/** Find an entry through the project-scoped timesheet collection. */
export async function getBasecampProjectTimesheetEntry(
    projectId: number | string,
    entryId: number | string,
): Promise<BasecampTimesheetEntry | null> {
    try {
        return await findProjectTimesheetEntry(projectId, entryId);
    } catch (error) {
        console.error('[Basecamp] getProjectTimesheetEntry error:', error);
        return null;
    }
}

async function findProjectTimesheetEntry(
    projectId: number | string,
    entryId: number | string,
): Promise<BasecampTimesheetEntry | null> {
    const pid = safeId(projectId, 'projectId');
    const eid = safeId(entryId, 'entryId');
    let url: string | null = `${BASE_URL()}/projects/${pid}/timesheet.json`;
    const seen = new Set<string>();
    while (url) {
        seen.add(url);
        const response = await basecampFetch(url);
        if (!response.ok) throw new Error(`Basecamp project timesheet read failed (${response.status})`);
        const page = await response.json() as BasecampTimesheetEntry[];
        const entry = page.find(candidate => String(candidate.id) === eid);
        if (entry) return entry;
        url = nextPageUrl(response.headers.get('Link'), seen);
    }
    return null;
}

/**
 * List a project's timesheet entries so a lost create response can be recovered
 * from provider provenance instead of writing a duplicate entry. Paging is
 * capped because this only ever runs on a retry after a failed sync.
 */
export async function listBasecampProjectTimesheetEntries(
    projectId: number | string,
    maxPages = 10,
): Promise<BasecampTimesheetEntry[]> {
    try {
        const pid = safeId(projectId, 'projectId');
        const entries: BasecampTimesheetEntry[] = [];
        const seen = new Set<string>();
        let url: string | null = `${BASE_URL()}/projects/${pid}/timesheet.json`;
        for (let page = 0; url && page < maxPages; page += 1) {
            seen.add(url);
            const res: Response = await basecampFetch(url);
            if (!res.ok) return entries;
            entries.push(...await res.json() as BasecampTimesheetEntry[]);
            url = nextPageUrl(res.headers.get('Link'), seen);
        }
        return entries;
    } catch (err) {
        console.error('[Basecamp] listProjectTimesheetEntries error:', err);
        return [];
    }
}

/** Create a timesheet entry under a recording (todo or project timesheet). */
export async function createBasecampTimesheetEntry(
    recordingId: number | string,
    params: {
        date: string;         // YYYY-MM-DD
        hours: number;        // decimal hours
        description?: string;
        personId?: number;    // defaults to the authenticated Basecamp user
    },
): Promise<{ id: number; appUrl: string } | null> {
    try {
        const body: Record<string, unknown> = { date: params.date, hours: String(params.hours) };
        if (params.description) body.description = params.description;
        if (params.personId) body.person_id = params.personId;

        const res = await basecampFetch(
            `${BASE_URL()}/recordings/${safeId(recordingId, 'recordingId')}/timesheet/entries.json`,
            { method: 'POST', body: JSON.stringify(body) },
        );
        if (!res.ok) throw new Error(`Basecamp createTimesheetEntry failed: ${res.status} ${await res.text()}`);
        const entry = await res.json() as BasecampTimesheetEntry;
        return { id: entry.id, appUrl: entry.app_url };
    } catch (err) {
        console.error('[Basecamp] createTimesheetEntry error:', err);
        return null;
    }
}

/** Update a timesheet entry. Returns 'not_found' when it was deleted in Basecamp. */
export async function updateBasecampTimesheetEntry(
    entryId: number | string,
    patch: { date?: string; hours?: number; description?: string; personId?: number },
): Promise<'ok' | 'not_found' | 'error'> {
    try {
        const body: Record<string, unknown> = {};
        if (patch.date !== undefined) body.date = patch.date;
        if (patch.hours !== undefined) body.hours = String(patch.hours);
        if (patch.description !== undefined) body.description = patch.description;
        if (patch.personId) body.person_id = patch.personId;

        const res = await basecampFetch(
            `${BASE_URL()}/timesheet_entries/${safeId(entryId, 'entryId')}.json`,
            { method: 'PUT', body: JSON.stringify(body) },
        );
        if (res.status === 404) return 'not_found';
        return res.ok ? 'ok' : 'error';
    } catch (err) {
        console.error('[Basecamp] updateTimesheetEntry error:', err);
        return 'error';
    }
}

/** Delete a timesheet entry. Treats an already-deleted entry as success. */
export async function deleteBasecampTimesheetEntry(entryId: number | string): Promise<boolean> {
    try {
        const res = await basecampFetch(
            `${BASE_URL()}/timesheet_entries/${safeId(entryId, 'entryId')}.json`,
            { method: 'DELETE' },
        );
        return res.ok || res.status === 404;
    } catch (err) {
        console.error('[Basecamp] deleteTimesheetEntry error:', err);
        return false;
    }
}

/**
 * Fetch the timesheet report as CSV for one person and date range.
 *
 * The CSV lives on the API host and accepts the OAuth bearer, so no manual
 * download is needed. It is also more accurate than the JSON project endpoint,
 * which repeats entries across pages.
 */
export async function fetchTimesheetCsv(input: {
    personId: string;
    from: string;
    to: string;
}): Promise<string | 'unavailable'> {
    try {
        const person = safeId(input.personId, 'personId');
        const query = new URLSearchParams({
            start_date: input.from,
            end_date: input.to,
        });
        query.append('people_ids[]', person);

        const res = await basecampFetch(`${BASE_URL()}/reports/timesheet.csv?${query}`);
        if (!res.ok) return 'unavailable';
        return await res.text();
    } catch (err) {
        console.error('[Basecamp] fetchTimesheetCsv error:', err);
        return 'unavailable';
    }
}

/** Post a comment on a Basecamp todo */
export async function createBasecampComment(
    projectId: number | string,
    todoId: number | string,
    content: string,
): Promise<number | null> {
    try {
        const res = await basecampFetch(
            `${BASE_URL()}/buckets/${projectId}/recordings/${todoId}/comments.json`,
            { method: 'POST', body: JSON.stringify({ content }) },
        );
        if (!res.ok) throw new Error(`Basecamp createComment failed: ${res.status}`);
        const comment = await res.json() as { id: number };
        return comment.id;
    } catch (err) {
        console.error('[Basecamp] createComment error:', err);
        return null;
    }
}

export async function readBasecampComment(
    projectId: number | string,
    commentId: number | string,
): Promise<{ content: string } | 'not_found' | 'error'> {
    try {
        const res = await fetchBasecampComment(projectId, commentId);
        if (res.status === 404) return 'not_found';
        if (!res.ok) throw new Error(`Basecamp readComment failed: ${res.status}`);
        const comment = await res.json() as { content?: unknown };
        if (typeof comment.content === 'string') return { content: comment.content };
        return 'error';
    } catch (err) {
        console.error('[Basecamp] readComment error:', err);
        return 'error';
    }
}

function fetchBasecampComment(projectId: number | string, commentId: number | string, signal?: AbortSignal) {
    return basecampFetch(
        `${BASE_URL()}/buckets/${safeId(projectId)}/comments/${safeId(commentId)}.json`,
        { signal },
    );
}

export interface BasecampCommentRecording {
    id: string;
    content: string;
    parentId: string;
    creatorName: string | null;
    createdAt: string;
}

/** Read the authenticated comment and its linkage for webhook verification. */
export async function readBasecampCommentRecording(
    projectId: string,
    commentId: string,
): Promise<{ ok: true; comment: BasecampCommentRecording } | { ok: false; status: number }> {
    try {
        const res = await fetchBasecampComment(projectId, commentId, AbortSignal.timeout(5_000));
        if (!res.ok) return { ok: false, status: res.status };
        const comment = await res.json() as {
            id: unknown;
            content: unknown;
            parent?: { id: unknown };
            creator?: { name: unknown };
            created_at: unknown;
        };
        const parentId = comment.parent?.id;
        if (
            (typeof comment.id !== 'number' && typeof comment.id !== 'string')
            || (typeof parentId !== 'number' && typeof parentId !== 'string')
            || typeof comment.content !== 'string'
            || typeof comment.created_at !== 'string'
            || !Number.isFinite(Date.parse(comment.created_at))
        ) return { ok: false, status: 502 };
        return {
            ok: true,
            comment: {
                id: safeId(comment.id),
                parentId: safeId(parentId),
                content: comment.content,
                creatorName: typeof comment.creator?.name === 'string' ? comment.creator.name : null,
                createdAt: comment.created_at,
            },
        };
    } catch {
        return { ok: false, status: 502 };
    }
}

export async function updateBasecampComment(
    projectId: number | string,
    commentId: number | string,
    content: string,
): Promise<'ok' | 'not_found' | 'error'> {
    try {
        const res = await basecampFetch(
            `${BASE_URL()}/buckets/${projectId}/comments/${commentId}.json`,
            { method: 'PUT', body: JSON.stringify({ content }) },
        );
        if (res.status === 404) return 'not_found';
        if (!res.ok) throw new Error(`Basecamp updateComment failed: ${res.status}`);
        return 'ok';
    } catch (err) {
        console.error('[Basecamp] updateComment error:', err);
        return 'error';
    }
}

/**
 * Every to-do in a project, across every todolist in every todoset, tagged
 * with the list it came from.
 *
 * Completed to-dos are included by default here — unlike `listBasecampTodos`,
 * whose callers are importing forward-looking work. The timesheet picker is
 * looking backward: time is logged against work that is already finished, so
 * excluding completed to-dos would hide the common case.
 *
 * This is several provider calls. Fetch it once when a picker opens, never
 * per keystroke.
 */
export async function listAllBasecampProjectTodos(
    projectId: number | string,
    includeCompleted = true,
): Promise<Array<BasecampTodoFull & { todolistTitle: string | null }>> {
    const todolists = await listBasecampTodolists(projectId);
    if (todolists.length === 0) return [];

    const perList = await Promise.all(
        todolists.map(async list => {
            const todos = await listBasecampTodos(projectId, list.id, includeCompleted);
            const title = list.title || list.name || null;
            return todos.map(todo => ({ ...todo, todolistTitle: title }));
        }),
    );
    return perList.flat();
}
