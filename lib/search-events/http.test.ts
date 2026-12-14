import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchEventsHandlers, parseManualEvent, type SearchEventsAuth, type SearchEventsHttpDependencies } from './http.ts';
import type { SearchEvent } from './model.ts';
import { SearchEventsUnavailable } from './store.ts';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const NOTE = '44444444-4444-4444-8444-444444444444';
const GOOGLE = '55555555-5555-4555-8555-555555555555';

const google: SearchEvent = {
    id: GOOGLE, source: 'google_status', kind: 'core_update', title: 'November 2026 core update', status: 'complete',
    announcedAt: '2026-11-10T18:06:00Z', startedAt: '2026-11-10T18:07:10Z', endedAt: '2026-11-24T14:03:00Z', sourceUrl: 'https://status.search.google.com/incidents/x', addedBy: null,
};
const note: SearchEvent = {
    id: NOTE, source: 'manual', kind: 'gsc_data_issue', title: 'Search Console data delay', status: 'complete',
    announcedAt: null, startedAt: '2026-11-09T00:00:00Z', endedAt: '2026-11-11T00:00:00Z', sourceUrl: null, addedBy: 'Carlos Morones',
};

function harness(patch: Partial<SearchEventsHttpDependencies> & { role?: 'owner' | 'admin' | 'member' | 'viewer' | 'outsider' } = {}) {
    const calls: string[] = [];
    // Notes in the store, by organization. Only manual rows can be changed.
    const notes = new Map([[NOTE, ORG]]);
    const deps: SearchEventsHttpDependencies = {
        enabled: () => true,
        async authorize(organizationId): Promise<SearchEventsAuth> {
            if (patch.role === 'outsider' || organizationId !== ORG) return { ok: false, status: 403, error: 'Forbidden' };
            return { ok: true, userId: 'user', organizationId: ORG, canEdit: patch.role !== 'viewer' };
        },
        list: async () => [google, note],
        async create(organizationId, userId, input) {
            calls.push(`create:${organizationId}:${input.title}`);
            return { ...note, id: 'new', title: input.title };
        },
        async update(organizationId, id, input) {
            calls.push(`update:${organizationId}:${id}`);
            return notes.get(id) === organizationId ? { ...note, title: input.title } : null;
        },
        async remove(organizationId, id) {
            calls.push(`remove:${organizationId}:${id}`);
            return notes.get(id) === organizationId;
        },
        now: () => new Date('2026-12-14T00:00:00Z'),
        ...patch,
    };
    return { handlers: createSearchEventsHandlers(deps), calls };
}

const body = (value: unknown, method = 'POST') => new Request('http://local/api/search-events', { method, body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });
const valid = { organizationId: ORG, title: 'Search Console data delay', kind: 'gsc_data_issue', startDate: '2026-11-09', endDate: '2026-11-11' };

test('the list is hidden while the flag is off and nothing is read', async () => {
    let listed = false;
    const { handlers, calls } = harness({ enabled: () => false, list: async () => { listed = true; return []; } });
    assert.deepEqual(await (await handlers.GET(new Request(`http://local/api/search-events?organizationId=${ORG}`))).json(), { enabled: false });
    assert.equal(listed, false);
    assert.equal((await handlers.POST(body(valid))).status, 404);
    assert.deepEqual(calls, []);
});

test('members see Google events and their notes; viewers see them read-only', async () => {
    const member = await (await harness().handlers.GET(new Request(`http://local/api/search-events?organizationId=${ORG}`))).json();
    assert.equal(member.canEdit, true);
    assert.deepEqual(member.events.map((event: SearchEvent) => event.id), [GOOGLE, NOTE]);
    const viewer = await (await harness({ role: 'viewer' }).handlers.GET(new Request(`http://local/api/search-events?organizationId=${ORG}`))).json();
    assert.equal(viewer.canEdit, false);
    const outsider = await harness({ role: 'outsider' }).handlers.GET(new Request(`http://local/api/search-events?organizationId=${OTHER}`));
    assert.equal(outsider.status, 403);
});

test('before migration 181 the list says it is not set up instead of failing', async () => {
    const response = await harness({ list: async () => null }).handlers.GET(new Request(`http://local/api/search-events?organizationId=${ORG}`));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { enabled: true, ready: false, canEdit: false, events: [], message: 'Search events are not set up yet.' });
    const write = await harness({ create: async () => { throw new SearchEventsUnavailable(); } }).handlers.POST(body(valid));
    assert.equal(write.status, 503);
});

test('staff add, change and delete their own notes', async () => {
    const { handlers, calls } = harness();
    assert.equal((await handlers.POST(body(valid))).status, 201);
    assert.equal((await handlers.PATCH(body({ ...valid, id: NOTE }, 'PATCH'))).status, 200);
    assert.equal((await handlers.DELETE(new Request(`http://local/api/search-events?organizationId=${ORG}&id=${NOTE}`, { method: 'DELETE' }))).status, 200);
    assert.deepEqual(calls, [`create:${ORG}:Search Console data delay`, `update:${ORG}:${NOTE}`, `remove:${ORG}:${NOTE}`]);
});

test('viewers, other agencies and Google events cannot be changed', async () => {
    const viewer = harness({ role: 'viewer' });
    assert.equal((await viewer.handlers.POST(body(valid))).status, 403);
    assert.equal((await viewer.handlers.DELETE(new Request(`http://local/api/search-events?organizationId=${ORG}&id=${NOTE}`, { method: 'DELETE' }))).status, 403);
    assert.deepEqual(viewer.calls, []);

    const outsider = harness({ role: 'outsider' });
    assert.equal((await outsider.handlers.POST(body({ ...valid, organizationId: OTHER }))).status, 403);
    assert.deepEqual(outsider.calls, []);

    const { handlers } = harness();
    assert.equal((await handlers.PATCH(body({ ...valid, id: GOOGLE }, 'PATCH'))).status, 404);
    assert.equal((await handlers.DELETE(new Request(`http://local/api/search-events?organizationId=${ORG}&id=${GOOGLE}`, { method: 'DELETE' }))).status, 404);
});

test('a note needs a name, a type a person can log, and real dates in order', () => {
    assert.equal(parseManualEvent({ ...valid, endDate: '' }).ok, true);
    assert.deepEqual(parseManualEvent({ ...valid, title: '  ' }), { ok: false, error: 'Add a short name for the event.' });
    assert.deepEqual(parseManualEvent({ ...valid, kind: 'core_update' }), { ok: false, error: 'Pick what kind of event this is.' });
    assert.deepEqual(parseManualEvent({ ...valid, startDate: '2026-02-30' }), { ok: false, error: 'Add the day it started.' });
    assert.deepEqual(parseManualEvent({ ...valid, endDate: '2026-11-01' }), { ok: false, error: 'The end day must be on or after the start day.' });
});
