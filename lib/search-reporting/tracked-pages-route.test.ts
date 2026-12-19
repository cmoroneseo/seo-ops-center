import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrackedPagesHandler, type TrackedPagesAdmin, type TrackedPagesQuery } from './tracked-pages-route';

const org = '11111111-1111-4111-8111-111111111111';
const client = '44444444-4444-4444-8444-444444444444';
const pageKey = 'example-hvac.test/services/heating';

type Row = Record<string, unknown>;

function handler(options: { role?: string; tracked?: Row[] } = {}) {
    const tracked = options.tracked ?? [{ page_key: pageKey, title: 'Heating', page_type: 'Service page', launch_date: null }];
    const updates: Row[] = [];
    const db: TrackedPagesAdmin = {
        from(table: string) {
            const filters: Record<string, unknown> = {};
            let pending: Row | null = null;
            const api = {
                select() { return api; },
                eq(column: string, value: unknown) { filters[column] = value; return api; },
                order() { return api; },
                not() { return api; },
                insert() { return Promise.resolve({ data: null, error: null }); },
                upsert() { return Promise.resolve({ data: null, error: null }); },
                update(values: unknown) { pending = values as Row; return api; },
                delete() { return api; },
                async maybeSingle() {
                    if (table === 'clients') return { data: { domain: 'https://www.luxurioushvacinc.com/' }, error: null };
                    if (table === 'client_tracked_pages' && pending) {
                        const row = tracked.find(item => item.page_key === filters.page_key && filters.client_id === client);
                        if (!row) return { data: null, error: null };
                        Object.assign(row, pending);
                        updates.push({ ...pending, page_key: filters.page_key });
                        return { data: { page_key: row.page_key }, error: null };
                    }
                    return { data: null, error: null };
                },
                then(resolve: (value: { data: unknown; error: null }) => unknown) {
                    const data = table === 'client_tracked_pages' ? tracked
                        : table === 'deliverables' ? []
                        : table === 'client_tracked_page_views' ? []
                        : [];
                    return Promise.resolve({ data, error: null }).then(resolve);
                },
            };
            return api as unknown as TrackedPagesQuery;
        },
    };
    const api = createTrackedPagesHandler({
        authorize: async () => ({ ok: true, organizationId: org, clientId: client, role: options.role ?? 'member' }),
        db: () => db,
        loadResults: async () => ({ connected: true, byId: {}, pages: [] }),
        now: () => new Date('2026-12-19T18:00:00.000Z'),
    });
    return { api, tracked, updates };
}

function post(body: unknown) {
    return new Request('https://app.test/api/search-reporting/tracked-pages?clientId=' + client, {
        method: 'POST',
        headers: { origin: 'https://app.test', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
}

test('a team member can set, edit, and clear a tracked page launch date', async () => {
    const { api, tracked, updates } = handler();
    assert.equal((await api.POST(post({ action: 'set_date', key: pageKey, launchDate: '2026-11-02' }))).status, 200);
    assert.equal(tracked[0].launch_date, '2026-11-02');
    assert.equal((await api.POST(post({ action: 'set_date', key: pageKey, launchDate: '2026-11-10' }))).status, 200);
    assert.equal(tracked[0].launch_date, '2026-11-10');
    assert.equal((await api.POST(post({ action: 'set_date', key: pageKey, launchDate: null }))).status, 200);
    assert.equal(tracked[0].launch_date, null);
    assert.deepEqual(updates.map(row => row.launch_date), ['2026-11-02', '2026-11-10', null]);
});

test('a viewer cannot set a tracked page launch date', async () => {
    const { api, tracked } = handler({ role: 'viewer' });
    const response = await api.POST(post({ action: 'set_date', key: pageKey, launchDate: '2026-11-02' }));
    assert.equal(response.status, 403);
    assert.equal(tracked[0].launch_date, null);
});

test('an invalid launch date is rejected before the row is updated', async () => {
    const { api, tracked, updates } = handler();
    assert.equal((await api.POST(post({ action: 'set_date', key: pageKey, launchDate: '2026-13-40' }))).status, 400);
    assert.equal((await api.POST(post({ action: 'set_date', key: pageKey, launchDate: 'Nov 2' }))).status, 400);
    assert.equal(tracked[0].launch_date, null);
    assert.equal(updates.length, 0);
});
