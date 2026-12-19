import test from 'node:test';
import assert from 'node:assert/strict';
import { createUrlResultsHandler } from './url-results-route';
import { loadUrlResults } from './url-results-load';
import type { UrlResultsLoadInput } from './url-results-load';
import type { SearchReportingAdmin } from './load';

const org = '11111111-1111-4111-8111-111111111111';
const client = '44444444-4444-4444-8444-444444444444';
const foreign = '55555555-5555-4555-8555-555555555555';

function handler(options: { fail?: boolean } = {}) {
    const calls: { load?: UrlResultsLoadInput } = {};
    const api = createUrlResultsHandler({
        authorize: async (clientId) => clientId === client
            ? { ok: true, organizationId: org, clientId: client }
            : { ok: false, status: 403, error: 'Forbidden' },
        load: async (input) => {
            calls.load = input;
            if (options.fail) throw new Error('secret token from postgres');
            return { connected: false, byId: {} };
        },
        now: () => new Date('2026-10-10T18:00:00.000Z'),
    });
    return { api, calls };
}

test('a cross-org client is forbidden before URL results are read', async () => {
    const { api, calls } = handler();
    const response = await api(new Request(`https://app.test/api/search-reporting/url-results?clientId=${foreign}`));
    assert.equal(response.status, 403);
    assert.equal(calls.load, undefined);
});

test('URL results use the membership organization', async () => {
    const { api, calls } = handler();
    const response = await api(new Request(`https://app.test/api/search-reporting/url-results?clientId=${client}&orgId=99999999-9999-4999-8999-999999999999`));
    assert.equal(response.status, 200);
    assert.equal(calls.load?.organizationId, org);
    assert.equal(calls.load?.clientId, client);
    const body = await response.json() as { connected: boolean };
    assert.equal(body.connected, false);
    assert.equal(JSON.stringify(body).includes('99999999'), false);
});

test('a read failure does not echo the upstream message', async () => {
    const { api } = handler({ fail: true });
    const response = await api(new Request(`https://app.test/api/search-reporting/url-results?clientId=${client}`));
    assert.equal(response.status, 500);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'Unable to read URL results');
    assert.equal(JSON.stringify(body).includes('secret'), false);
});

test('a connected client with no stored rows is not indexed, and no property shows nothing', async () => {
    const filters: { table: string; column: string; value: unknown }[] = [];
    function adminFor(property: string | null): SearchReportingAdmin {
        return {
            from(table: string) {
                const api = {
                    select() { return api; },
                    eq(column: string, value: unknown) { filters.push({ table, column, value }); return api; },
                    gte() { return api; },
                    lte() { return api; },
                    in() { return api; },
                    order() { return api; },
                    async range() {
                        if (table === 'tasks') {
                            return {
                                data: [{
                                    id: 'piece',
                                    published_url: 'https://www.example.com/chino/',
                                    completed_at: '2026-10-08T20:00:00.000Z',
                                    status: 'done',
                                }],
                                error: null,
                            };
                        }
                        if (table === 'gsc_live_url_checks' && property) {
                            return {
                                data: [{
                                    url_key: 'example.com/chino',
                                    coverage_start: '2026-10-05',
                                    query_window_start: '2026-10-08',
                                    query_window_end: '2026-10-10',
                                    has_rows: false,
                                }],
                                error: null,
                            };
                        }
                        return { data: [], error: null };
                    },
                    async maybeSingle() {
                        if (table === 'client_integrations') {
                            return { data: property ? { site_url: property } : null, error: null };
                        }
                        return { data: null, error: null };
                    },
                };
                return api;
            },
        };
    }

    const disconnected = await loadUrlResults({
        organizationId: org,
        clientId: client,
        now: new Date('2026-10-10T18:00:00.000Z'),
    }, adminFor(null));
    assert.deepEqual(disconnected, { connected: false, byId: {} });

    const connected = await loadUrlResults({
        organizationId: org,
        clientId: client,
        now: new Date('2026-10-10T18:00:00.000Z'),
    }, adminFor('sc-domain:example.com'));
    assert.equal(connected.connected, true);
    assert.equal(connected.byId.piece?.kind, 'not_indexed');
    assert.deepEqual(connected.pages, [{
        id: 'piece',
        url: 'https://www.example.com/chino/',
        goLive: '2026-10-08',
    }]);
    assert.equal(filters.some(filter => filter.table === 'tasks' && filter.column === 'organization_id' && filter.value === org), true);
    assert.equal(filters.some(filter => filter.column === 'property' && filter.value === 'sc-domain:example.com'), true);
});

test('a completed task without a live URL is omitted, and a missing Search Console check is not stored as zero', async () => {
    const admin: SearchReportingAdmin = {
        from(table: string) {
            const api = {
                select() { return api; },
                eq() { return api; },
                gte() { return api; },
                lte() { return api; },
                in() { return api; },
                order() { return api; },
                async range() {
                    if (table === 'tasks') {
                        return {
                            data: [
                                {
                                    id: 'draft-finish',
                                    published_url: null,
                                    completed_at: '2026-10-08T20:00:00.000Z',
                                    status: 'done',
                                },
                                {
                                    id: 'live-piece',
                                    published_url: 'https://www.example.com/services/heating',
                                    completed_at: '2026-10-09T20:00:00.000Z',
                                    status: 'done',
                                },
                            ],
                            error: null,
                        };
                    }
                    return { data: [], error: null };
                },
                async maybeSingle() {
                    if (table === 'client_integrations') {
                        return { data: { site_url: 'sc-domain:example.com' }, error: null };
                    }
                    return { data: null, error: null };
                },
            };
            return api;
        },
    };

    const loaded = await loadUrlResults({
        organizationId: org,
        clientId: client,
        now: new Date('2026-10-10T18:00:00.000Z'),
    }, admin);
    assert.equal(loaded.connected, true);
    assert.deepEqual(loaded.pages, [{
        id: 'live-piece',
        url: 'https://www.example.com/services/heating',
        goLive: '2026-10-09',
    }]);
    assert.equal(loaded.pages?.some(page => page.id === 'draft-finish'), false);
    assert.equal(loaded.byId['draft-finish'], undefined);
    assert.equal(loaded.byId['live-piece'], undefined);
    assert.equal(JSON.stringify(loaded.byId).includes('"clicks":0'), false);
});

test('a tracked page launch date starts measurement and overrides the published deliverable date', async () => {
    const admin: SearchReportingAdmin = {
        from(table: string) {
            const api = {
                select() { return api; },
                eq() { return api; },
                gte() { return api; },
                lte() { return api; },
                in() { return api; },
                order() { return api; },
                async range() {
                    if (table === 'deliverables') {
                        return {
                            data: [{
                                id: 'piece',
                                published_url: 'https://www.example-hvac.test/services/heating',
                                delivered_on: '2026-10-01',
                                status: 'Published',
                            }],
                            error: null,
                        };
                    }
                    if (table === 'client_tracked_pages') {
                        return {
                            data: [
                                { page_key: 'example-hvac.test/services/heating', launch_date: '2026-10-08' },
                                { page_key: 'example-hvac.test/services/cooling', launch_date: '2026-10-09' },
                            ],
                            error: null,
                        };
                    }
                    if (table === 'gsc_live_url_checks') {
                        return {
                            data: [
                                { url_key: 'example-hvac.test/services/heating', coverage_start: '2026-10-01', query_window_start: '2026-10-08', query_window_end: '2026-10-10', has_rows: true },
                                { url_key: 'example-hvac.test/services/cooling', coverage_start: '2026-10-01', query_window_start: '2026-10-09', query_window_end: '2026-10-10', has_rows: false },
                            ],
                            error: null,
                        };
                    }
                    if (table === 'gsc_live_url_days') {
                        return {
                            data: [{ url_key: 'example-hvac.test/services/heating', data_date: '2026-10-09', clicks: 6, impressions: 80, position: 5 }],
                            error: null,
                        };
                    }
                    return { data: [], error: null };
                },
                async maybeSingle() {
                    if (table === 'client_integrations') return { data: { site_url: 'sc-domain:example-hvac.test' }, error: null };
                    return { data: null, error: null };
                },
            };
            return api;
        },
    };

    const loaded = await loadUrlResults({
        organizationId: org,
        clientId: client,
        now: new Date('2026-10-10T18:00:00.000Z'),
        includeDaily: true,
    }, admin);
    assert.equal(loaded.pages?.find(page => page.id === 'piece')?.goLive, '2026-10-08');
    assert.equal(loaded.pages?.find(page => page.id === 'example-hvac.test/services/cooling')?.goLive, '2026-10-09');
    assert.equal(loaded.byId.piece?.kind, 'measured');
    if (loaded.byId.piece?.kind === 'measured') assert.equal(loaded.byId.piece.clicks, 6);
    assert.equal(loaded.byId['example-hvac.test/services/cooling']?.kind, 'not_indexed');
    assert.equal(JSON.stringify(loaded.byId).includes('"clicks":0'), false);
    assert.equal(loaded.daily?.['example-hvac.test/services/heating']?.[0]?.clicks, 6);
});

test('tracked pages without a launch date do not invent Search Console zeros', async () => {
    const admin: SearchReportingAdmin = {
        from(table: string) {
            const api = {
                select() { return api; },
                eq() { return api; },
                gte() { return api; },
                lte() { return api; },
                in() { return api; },
                order() { return api; },
                async range() {
                    if (table === 'client_tracked_pages') {
                        return { data: [{ page_key: 'example-hvac.test/services/heating', launch_date: null }], error: null };
                    }
                    if (table === 'gsc_live_url_days') {
                        return { data: [{ url_key: 'example-hvac.test/services/heating', data_date: '2026-10-09', clicks: 6, impressions: 80, position: 5 }], error: null };
                    }
                    return { data: [], error: null };
                },
                async maybeSingle() {
                    if (table === 'client_integrations') return { data: { site_url: 'sc-domain:example-hvac.test' }, error: null };
                    return { data: null, error: null };
                },
            };
            return api;
        },
    };
    const loaded = await loadUrlResults({
        organizationId: org,
        clientId: client,
        now: new Date('2026-10-10T18:00:00.000Z'),
        includeDaily: true,
    }, admin);
    assert.deepEqual(loaded.pages, []);
    assert.equal(loaded.byId['example-hvac.test/services/heating'], undefined);
    assert.equal(JSON.stringify(loaded).includes('"clicks":0'), false);
    assert.equal(loaded.daily?.['example-hvac.test/services/heating']?.[0]?.clicks, 6);
});
