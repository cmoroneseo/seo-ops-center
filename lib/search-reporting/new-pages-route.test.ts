import assert from 'node:assert/strict';
import test from 'node:test';

import { dateOffset } from '../gsc/history';
import type { SearchQuery, SearchReportingAdmin } from './load';
import { newPagePreviewEnabled } from './new-pages-config';
import { loadNewPages } from './new-pages-load';
import { createNewPagesHandler } from './new-pages-route';

const clientId = 'abcdef01-2345-4678-9abc-def012345678';
const organizationId = 'org';
const now = new Date('2026-07-27T03:00:00Z'); // July 26 PT, seven days after the last final day.
const request = new Request('https://app.test/api/search-reporting/tracked-pages/new-pages?clientId=' + clientId);
const authorize = async () => ({ ok: true as const, clientId, organizationId, role: 'viewer' });
const env = { NEW_PAGE_PREVIEW_CLIENT_IDS: 'invalid, ' + clientId.toUpperCase() };

test('authorization failures match the tracked pages 404 before checking rollout or reading history', async () => {
    for (const status of [401, 403, 404]) {
        const get = createNewPagesHandler({
            authorize: async id => {
                assert.equal(id, clientId);
                return { ok: false, status, error: 'denied' };
            },
            load: async () => assert.fail('unauthorized read'), now: () => now,
        });
        const response = await get(request);
        assert.equal(response.status, 404);
        assert.deepEqual(await response.json(), { error: 'Workspace unavailable' });
    }
});

test('pilot defaults, replacement allowlist and off switch gate reads', async () => {
    const pilot = '609a077b-89c9-447e-b40f-370189be8a84';
    assert.equal(newPagePreviewEnabled(pilot, {}), true);
    assert.equal(newPagePreviewEnabled(pilot, { NEW_PAGE_PREVIEW_CLIENT_IDS: '  ' }), true);
    assert.equal(newPagePreviewEnabled(pilot, env), false);
    assert.equal(newPagePreviewEnabled(clientId, env), true);
    for (const flags of [{}, { ...env, NEW_PAGE_PREVIEW_ENABLED: 'false' }]) {
        const get = createNewPagesHandler({ authorize, env: flags, now: () => now,
            load: async () => assert.fail('disabled read') });
        const response = await get(request);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { enabled: false });
    }
});

function fixture() {
    const scope = { client_id: clientId, organization_id: organizationId };
    const day = { ...scope, property: 'sc-domain:example.com', search_type: 'web', is_incomplete: false, page_limited: false };
    const fact = { day_id: 'd0', grain: 'page', page: 'https://example.com/new', impressions: 10, clicks: 2 };
    const tables: Record<string, Record<string, unknown>[]> = {
        clients: [{ id: clientId, organization_id: organizationId, status: 'active', domain: null }],
        client_integrations: [{ ...scope, service: 'gsc', site_url: day.property }],
        client_tracked_pages: [
            ...Array.from({ length: 1000 }, (_, i) => ({ client_id: clientId, page_key: 'example.com/a' + i })),
            { client_id: clientId, page_key: 'www.example.com/New/' },
        ],
        gsc_history_days: [
            ...Array.from({ length: 1001 }, (_, i) => ({ ...day, id: 'd' + (1000 - i), data_date: dateOffset('2026-07-19', i - 1000) })),
            { ...day, id: 'partial', data_date: '2026-07-20', is_incomplete: true },
            ...[{ search_type: 'image' }, { property: 'old' }, { client_id: 'other' }, { organization_id: 'other' }]
                .map(other => ({ ...day, ...other, id: 'foreign', data_date: '2026-07-19', page_limited: true })),
        ],
        gsc_history_facts: [
            ...Array(1000).fill({ ...fact, day_id: 'd1000', page: 'https://example.com/old' }),
            { ...fact, day_id: 'd1000', impressions: 1, page: 'https://example.com/back' },
            { ...fact, page: 'https://example.com/back' }, fact, { ...fact, grain: 'query_page' },
            { ...fact, page: 'https://example.com/product/boots' },
        ],
    };
    const ids: unknown[] = [];
    let issue: 'failed' | 'truncated' | undefined;
    const admin: SearchReportingAdmin = {
        from(table) {
            return { select() {
                let rows = tables[table];
                const query: SearchQuery = {
                    eq(key, value) { rows = rows.filter(row => row[key] === value); return query; },
                    in(key, values) {
                        if (key === 'day_id') ids.push(...values);
                        rows = rows.filter(row => values.includes(row[key]));
                        return query;
                    },
                    gte() { return query; }, lte() { return query; }, order() { return query; },
                    async maybeSingle() { return { data: rows[0] ?? null, error: null }; },
                    async range(from, to) {
                        if (table === 'gsc_history_facts' && rows[0]?.day_id === 'd1000') {
                            if (issue === 'failed') return { data: null, error: { message: 'failed chunk' } };
                            if (issue === 'truncated') return { data: rows.slice(0, 1000), error: null };
                        }
                        return { data: rows.slice(from, to + 1), error: null };
                    },
                };
                return query;
            } };
        },
    };
    const get = createNewPagesHandler({ authorize, env, now: () => now, load: input => loadNewPages(input, admin) });
    return { get, tables, ids, fail: (mode: typeof issue) => { issue = mode; } };
}

test('reads every scoped final day, fact page and tracked key, including history before the minimum', async () => {
    const { get, ids } = fixture();
    const response = await get(request);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.json();
    assert.equal(result.enabled, true);
    assert.equal(result.status, 'ok');
    assert.equal(new Set(ids).size, 1001);
    assert.ok(!ids.includes('partial'));
    assert.equal(result.totalMatching, 1);
    assert.equal(result.capped, false);
    assert.deepEqual(result.rows, [{ pageKey: 'example.com/new', url: 'https://example.com/new',
        firstSeen: '2026-07-19', impressions: 10, clicks: 2, alreadyTracked: true }]);
    assert.deepEqual(result.products, { totalMatching: 1, capped: false, rows: [
        { pageKey: 'example.com/product/boots', url: 'https://example.com/product/boots',
            firstSeen: '2026-07-19', impressions: 10, clicks: 2, alreadyTracked: false },
    ] });
    assert.equal('filtered' in result, false);
});

test('inactive clients, missing properties and unhealthy history stop before the fact read', async () => {
    for (const status of ['inactive', 'onboarding', 'active']) {
        const { get, tables, ids } = fixture();
        tables.clients[0].status = status;
        tables.client_integrations = [];
        assert.deepEqual(await (await get(request)).json(), status === 'active'
            ? { enabled: true, status: 'unavailable', reason: 'no_property' }
            : { enabled: true, status: 'skipped', reason: 'inactive_client' });
        assert.deepEqual(ids, []);
    }
    const { get, tables, ids } = fixture();
    tables.gsc_history_days[0].page_limited = true;
    assert.deepEqual(await (await get(request)).json(), { enabled: true, status: 'unavailable', reason: 'page_limited' });
    assert.deepEqual(ids, []);
});

test('a single failed or truncated chunk suppresses all results', async () => {
    for (const mode of ['failed', 'truncated'] as const) {
        const { get, fail } = fixture();
        fail(mode);
        assert.deepEqual(await (await get(request)).json(), { enabled: true, status: 'unavailable', reason: 'read_failed' });
    }
});
