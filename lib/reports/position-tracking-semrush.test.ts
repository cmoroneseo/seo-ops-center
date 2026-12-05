import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    getSemrushCampaigns, getSemrushDates, getSemrushPositionPage, SemrushPositionProviderError,
} from './position-tracking-semrush-provider';
import { createSemrushPositionTrackingHandler } from './position-tracking-semrush-route';
import { createMemoryRankingsCache, semrushRankingsCacheKey } from './position-tracking-semrush-cache';
import { semrushPositionCsv, type SemrushPositionLocation } from './position-tracking-semrush';

const team = '00000000-0000-4000-8000-000000000001';
const client = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const config = { apiKey: 'fixture-key', projectId: '42' };
const campaign = { id: '42_7', title: 'HVAC', trackedTarget: 'example.com', businessName: null, engine: 'GOOGLE', device: 'MOBILE', location: 'Corona, California', language: 'en' };
const priorDate = '2026-11-01';
const currentDate = '2026-11-28';
const endpoint = 'https://example.com/api/reports/position-tracking/semrush';
const meta = { success: true, status_code: 200 };

test('v4 adapter scopes requests by project, uses an Apikey header, and only reads allowed endpoints', async () => {
    const seen: URL[] = [];
    const mock: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        seen.push(url);
        assert.equal(url.host, 'api.semrush.com');
        assert.equal(new Headers(init?.headers).get('authorization'), 'Apikey fixture-key');
        assert.equal(url.href.includes('fixture-key'), false);
        assert.equal(init?.redirect, 'error');
        if (url.pathname.endsWith('/campaigns')) {
            return Response.json({ meta, data: { campaigns: [{
                project_id: 42, campaign_id: '42_7', title: 'HVAC', tracking_url: 'example.com',
                engine: 'GOOGLE', location: { name: 'Corona, California' }, device: 'MOBILE', language: 'en',
            }, { project_id: 43, campaign_id: '43_7' }] } });
        }
        if (url.pathname.endsWith('/tracking-points')) {
            return Response.json({ meta: { ...meta, campaign_id: '42_7' }, data: { tracking_points: [
                { date: priorDate }, { date: currentDate }, { date: currentDate }, { date: 'bad' }, { date: '2026-09-01' },
            ] } });
        }
        assert.equal(url.pathname.endsWith('/reports/overview/extended'), true);
        return Response.json({ meta: { ...meta, campaign_id: '42_7', channel: 'ORGANIC', date_from: priorDate, date_to: currentDate, total: 33, offset: 25 }, data: [
            { keyword: '=example', tracking_points: [
                { date: priorDate, is_crawled: true, position: 8 },
                { date: '2026-11-02', is_crawled: true, position: 2 },
                { date: currentDate, is_crawled: true, position: 5, url: 'https://example.com/furnace' },
            ] },
            { keyword: 'heating fall', volume: -1, tracking_points: [
                { date: priorDate, is_crawled: true, position: 0, serp_features: ['LOCAL_PACK'] },
                { date: '2026-10-31', is_crawled: true, position: 2 },
                { date: '2026-11-7', is_crawled: true, position: 2 },
                { date: currentDate, is_crawled: false, position: 3, url: 'javascript:alert(1)' },
            ] },
        ] });
    };
    assert.deepEqual(await getSemrushCampaigns(config, mock), [campaign]);
    assert.deepEqual(await getSemrushDates(config, campaign.id, priorDate, currentDate, mock), [currentDate, priorDate]);
    const result = await getSemrushPositionPage(config, { campaignId: campaign.id, priorDate, currentDate, offset: 25 }, mock);
    assert.equal(seen[0].searchParams.get('project_id'), '42');
    assert.deepEqual(Object.fromEntries(seen[1].searchParams), { date_from: priorDate, date_to: currentDate });
    assert.deepEqual(Object.fromEntries(seen[2].searchParams), {
        channel: 'ORGANIC', date_from: priorDate, date_to: currentDate, order_by: 'ORDER_BY_KEYWORD', direction: 'ASC', limit: '25', offset: '25',
    });
    assert.deepEqual(result, { total: 33, consumedRows: 2, rows: [
        { keyword: '=example', priorLocalPack: false, localPack: false, volume: null, history: [{ date: priorDate, position: 8 }, { date: '2026-11-02', position: 2 }, { date: currentDate, position: 5 }], priorPosition: 8, position: 5, movement: 3, url: 'https://example.com/furnace' },
        { keyword: 'heating fall', priorLocalPack: false, localPack: false, volume: null, history: [{ date: priorDate, position: null }], priorPosition: null, position: null, movement: null, url: null },
    ] });
    const csv = semrushPositionCsv([{ campaign, total: 33, truncated: false, rows: result.rows }], 'Demo', priorDate, currentDate);
    const [, firstRow] = csv.split(/\r?\n/);
    assert.ok(firstRow.includes(`"Corona, California",en,2026-11-01,2026-11-28,'=example,8,5,3,`));
    assert.equal(new URL(firstRow.split(',').at(-1) ?? '').href, 'https://example.com/furnace');
});

test('adapter rejects advisory HTTP 200 failures, wrong campaign responses, and empty project selectors', async () => {
    const fail: typeof fetch = async () => Response.json({ meta: { success: false, status_code: 403 }, data: { campaigns: [] } });
    await assert.rejects(getSemrushCampaigns(config, fail), SemrushPositionProviderError);
    await assert.rejects(getSemrushCampaigns({ ...config, projectId: '' }, fail), SemrushPositionProviderError);
    const wrong: typeof fetch = async () => Response.json({ meta: { ...meta, campaign_id: 'different' }, data: { tracking_points: [] } });
    await assert.rejects(getSemrushDates(config, campaign.id, priorDate, currentDate, wrong), SemrushPositionProviderError);
});

function request(override: Record<string, unknown> = {}, origin = 'https://example.com') {
    return new Request(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', origin },
        body: JSON.stringify({ action: 'positions', team, client, campaignIds: [campaign.id], priorDate, currentDate, ...override }),
    });
}

test('route authenticates staff and client/project ownership, and a page request is the only chargeable call', async () => {
    let role: 'viewer' | 'owner' = 'owner';
    let configured = true;
    let hasPrior = false;
    let charged = 0;
    const handler = createSemrushPositionTrackingHandler({
        authorize: async () => ({ ok: true, organizationId: team, userId: 'user', role }),
        clientExists: async (tenant, id) => tenant === team && id === client,
        loadConfig: async (tenant, id) => {
            assert.deepEqual([tenant, id], [team, client]);
            return configured ? config : null;
        },
        listCampaigns: async () => [campaign],
        listDates: async () => hasPrior ? [currentDate, priorDate] : [currentDate],
        getPage: async (connection, input) => {
            assert.deepEqual(connection, config);
            assert.deepEqual(input, { campaignId: campaign.id, priorDate, currentDate, offset: 0, businessName: null });
            charged += 1;
            return { total: 25, rows: Array.from({ length: 25 }, () => ({ keyword: 'x', priorLocalPack: false, localPack: false, volume: null, history: [], position: 2, priorPosition: 3, movement: 1, url: null })), consumedRows: 25 };
        },
        now: () => new Date('2026-12-01T20:00:00Z'),
    });
    assert.equal((await handler(request({ team: other }))).status, 409);
    assert.equal((await handler(request({ client: other }))).status, 404);
    assert.equal((await handler(request({}, 'https://other.example'))).status, 403);
    role = 'viewer';
    assert.equal((await handler(request())).status, 403);
    role = 'owner';
    configured = false;
    assert.deepEqual(await (await handler(request())).json(), { state: 'not_configured' });
    configured = true;
    assert.equal((await handler(request({ campaignIds: ['43_7'] }))).status, 404);
    assert.equal((await handler(request({ currentDate: '2026-11-31' }))).status, 400);
    assert.equal((await handler(request())).status, 400);
    assert.deepEqual(await (await handler(request({ action: 'campaigns', campaignIds: undefined }))).json(), { state: 'campaigns', campaigns: [campaign] });
    assert.deepEqual(await (await handler(request({ action: 'dates' }))).json(), { state: 'dates', dates: [currentDate] });
    assert.equal(charged, 0);
    hasPrior = true;
    const response = await handler(request());
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.json();
    assert.equal(result.state, 'positions');
    assert.equal(result.locations.length, 1);
    assert.equal(result.locations[0].rows.length, 25);
    assert.equal(result.locations[0].truncated, false);
    assert.equal(charged, 1);
});

test('Semrush is the default source and the automatic report displays its per-keyword cost', () => {
    const shell = readFileSync(new URL('../../components/reports/PositionTrackingReport.tsx', import.meta.url), 'utf8');
    const component = readFileSync(new URL('../../components/reports/SemrushPositionTracking.tsx', import.meta.url), 'utf8');
    const toolbar = readFileSync(new URL('../../components/reports/semrush/ReportToolbar.tsx', import.meta.url), 'utf8');
    const route = readFileSync(new URL('../../app/api/reports/position-tracking/semrush/route.ts', import.meta.url), 'utf8');
    assert.match(shell, /useState<[^>]+>\('semrush'\)/);
    assert.match(component, /viewer \? null : \{ \.\.\.scope, action: 'campaigns'/);
    assert.match(component, /validSelection \? \{ \.\.\.scope, action: 'dates'/);
    assert.match(component, /priorDate && currentDate\s+\? \{ \.\.\.scope, action: 'positions'/);
    assert.match(toolbar, /Each report uses about 10 Semrush units per keyword per location\. Reopening a report you already loaded is free\./);
    assert.doesNotMatch(component + toolbar, /Load Semrush tracking setups|Find saved check dates|Load Semrush rankings/);
    assert.match(route, /export const POST/);
    assert.match(route, /export const maxDuration = 60/);
    assert.doesNotMatch(route, /export const GET/);
});

const locations = ['Corona', 'Riverside', 'San Bernardino', 'Orange County'].map((name, index) => ({
    ...campaign, id: `42_${index + 1}`, location: `${name}, California`,
}));

test('v4 adapter returns all four locations in the mapped project', async () => {
    const mock: typeof fetch = async input => {
        assert.equal(new URL(String(input)).searchParams.get('project_id'), config.projectId);
        return Response.json({ meta, data: { campaigns: [
            ...locations.map(location => ({
                project_id: 42, campaign_id: location.id, title: location.title, tracking_url: location.trackedTarget,
                engine: location.engine, device: location.device, location: { name: location.location }, language: location.language,
            })),
            { project_id: 43, campaign_id: '43_1' },
        ] } });
    };
    assert.deepEqual(await getSemrushCampaigns(config, mock), locations);
});

function locationsHandler(overrides: Partial<Parameters<typeof createSemrushPositionTrackingHandler>[0]> = {}) {
    return createSemrushPositionTrackingHandler({
        authorize: async () => ({ ok: true, organizationId: team, userId: 'user', role: 'owner' }),
        clientExists: async () => true,
        loadConfig: async () => config,
        listCampaigns: async () => locations,
        listDates: async () => [currentDate, priorDate],
        now: () => new Date('2026-12-01T20:00:00Z'),
        ...overrides,
    });
}

const selectedLocations = [locations[0], locations[2]];
const selectedIds = [locations[2].id, locations[0].id];

test('dates intersect only the selected locations and are sorted newest first', async () => {
    const seen: string[] = [];
    const handler = locationsHandler({
        listDates: async (connection, id) => {
            assert.deepEqual(connection, config);
            seen.push(id);
            return [priorDate, `2026-11-1${id.at(-1)}`, currentDate, '2026-11-15'];
        },
    });
    const response = await handler(request({ action: 'dates', campaignIds: selectedIds }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { state: 'dates', dates: [currentDate, '2026-11-15', priorDate] });
    assert.deepEqual(seen, selectedLocations.map(location => location.id));
});

test('positions page selected locations in parallel and stop at each total or cap', async () => {
    const offsets = new Map<string, number[]>();
    const [firstId, secondId] = selectedLocations.map(location => location.id);
    let releaseFirstPage!: () => void;
    const firstPageGate = new Promise<void>(resolve => { releaseFirstPage = resolve; });
    const handler = locationsHandler({
        listDates: async (_connection, id) => {
            assert.ok(selectedIds.includes(id));
            return [currentDate, priorDate];
        },
        getPage: async (connection, input) => {
            assert.deepEqual(connection, config);
            assert.deepEqual([input.priorDate, input.currentDate], [priorDate, currentDate]);
            assert.ok(selectedIds.includes(input.campaignId));
            const calls = offsets.get(input.campaignId) ?? [];
            offsets.set(input.campaignId, calls);
            assert.equal(input.offset, calls.length * 25);
            calls.push(input.offset);
            if (input.campaignId === firstId && input.offset === 0) await firstPageGate;
            if (input.campaignId === secondId && input.offset === 0) {
                assert.deepEqual(offsets.get(firstId), [0]);
                releaseFirstPage();
            }
            const total = input.campaignId === firstId ? 26 : 1100;
            const consumedRows = Math.min(25, total - input.offset);
            return { total, consumedRows, rows: Array.from({ length: consumedRows }, (_, index) => ({
                keyword: `fake keyword ${input.offset + index}`, position: 2, priorPosition: 3, movement: 1, url: null,
                priorLocalPack: false, localPack: false, volume: null, history: [],
            })) };
        },
    });

    const response = await handler(request({ campaignIds: selectedIds }));
    assert.equal(response.status, 200);
    const { locations: reports, ...range } = await response.json() as {
        state: string; priorDate: string; currentDate: string; locations: SemrushPositionLocation[];
    };
    assert.deepEqual(range, { state: 'positions', priorDate, currentDate });
    assert.deepEqual(reports.map(report => report.campaign), selectedLocations);
    assert.deepEqual(reports.map(({ rows, total, truncated }) => [rows.length, total, truncated]), [[26, 26, false], [1000, 1100, true]]);
    assert.deepEqual(offsets.get(firstId), [0, 25]);
    assert.deepEqual(offsets.get(secondId), Array.from({ length: 40 }, (_, index) => index * 25));
    assert.deepEqual(reports[0].rows.map(row => row.keyword), Array.from({ length: 26 }, (_, index) => `fake keyword ${index}`));
    const [header, ...rows] = semrushPositionCsv(reports, 'Demo', priorDate, currentDate).trimEnd().split(/\r?\n/);
    assert.ok(header.split(',').includes('Location'));
    assert.equal(rows.length, 1026);
    for (const location of selectedLocations) {
        assert.ok(rows.some(row => row.includes(`,"${location.location}",en,`) && row.includes(',fake keyword 0,3,2,')));
    }
});

test('invalid location selections are rejected before requesting dates or rankings', async () => {
    const handler = locationsHandler({
        listDates: async () => assert.fail('Snapshot dates must not be requested'),
        getPage: async () => assert.fail('Rankings must not be requested'),
    });
    for (const [campaignIds, status, error] of [
        [undefined, 400, 'Choose at least one location.'],
        [[], 400, 'Choose at least one location.'],
        [campaign.id, 400, 'Choose at least one location.'],
        [['invalid id'], 400, 'Choose at least one location.'],
        [[locations[0].id, locations[0].id], 400, 'Choose at least one location.'],
        [Array.from({ length: 11 }, (_, index) => `42_${index + 1}`), 400, 'Choose up to 10 locations at once.'],
        [[locations[0].id, '43_1'], 404, 'Campaign not found for this client.'],
    ] as const) {
        for (const action of ['dates', 'positions']) {
            const response = await handler(request({ action, campaignIds }));
            assert.equal(response.status, status);
            assert.deepEqual(await response.json(), { error });
        }
    }
});

test('all locations requires both snapshots everywhere before loading rankings', async () => {
    const handler = locationsHandler({
        listDates: async (_connection, id) => id === '42_4' ? [currentDate] : [currentDate, priorDate],
        getPage: async () => assert.fail('Rankings must not be requested'),
    });
    const response = await handler(request({ campaignIds: locations.map(location => location.id) }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Semrush does not have both snapshots for these dates. Reload available dates.' });
});

test('a location failure fails the entire request with the existing error', async () => {
    const handler = locationsHandler({
        getPage: async (_connection, input) => {
            if (input.campaignId === '42_3') throw new SemrushPositionProviderError(502);
            return { total: 0, consumedRows: 0, rows: [] };
        },
    });
    const response = await handler(request({ campaignIds: locations.map(location => location.id) }));
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'Semrush Position Tracking could not return data. Try again later.' });
});

test('rankings cache reuses each page and isolates organizations, campaigns, dates, and offsets', async () => {
    const memory = createMemoryRankingsCache();
    const writes: number[] = [];
    const offsets: number[] = [];
    let organizationId = team;
    let campaignChecks = 0;
    let dateChecks = 0;
    const campaignId = locations[0].id;
    const handler = locationsHandler({
        authorize: async () => ({ ok: true, organizationId, userId: 'user', role: 'owner' }),
        listCampaigns: async () => { campaignChecks++; return locations; },
        listDates: async (_config, _id, from, to) => { dateChecks++; return [from, to]; },
        rankingsCache: {
            get: memory.get,
            async set(key, value, ttl) {
                writes.push(ttl);
                await memory.set(key, value, ttl);
            },
        },
        getPage: async (_config, { offset }) => {
            offsets.push(offset);
            const consumedRows = Math.min(25, 26 - offset);
            return { total: 26, consumedRows, rows: Array.from({ length: consumedRows }, (_, index) => ({
                keyword: `keyword ${offset + index}`, position: 2, priorPosition: 3, movement: 1, url: null,
                priorLocalPack: false, localPack: false, volume: null, history: [],
            })) };
        },
    });
    const load = async (overrides: Record<string, unknown> = {}) => {
        const response = await handler(request({ campaignIds: [campaignId], ...overrides }));
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        return response.json();
    };

    const first = await load();
    assert.equal(first.locations[0].rows.length, 26);
    assert.deepEqual(offsets, [0, 25]);
    assert.deepEqual(writes, [2_592_000, 2_592_000]);
    assert.deepEqual(await load(), first);
    assert.deepEqual(offsets, [0, 25]);
    assert.equal(campaignChecks, 2);
    assert.equal(dateChecks, 2);

    await memory.set(semrushRankingsCacheKey({ organizationId, campaignId, priorDate, currentDate, offset: 25 }), {}, 60);
    offsets.length = 0;
    assert.deepEqual(await load(), first);
    assert.deepEqual(offsets, [25]);

    for (const overrides of [
        { campaignIds: [locations[1].id] }, { priorDate: '2026-11-02' }, { currentDate: '2026-11-29' },
    ]) {
        offsets.length = 0;
        await load(overrides);
        assert.deepEqual(offsets, [0, 25]);
    }
    organizationId = other;
    offsets.length = 0;
    await load({ team: other });
    assert.deepEqual(offsets, [0, 25]);
});

test('failed pages are retried, today uses a six-hour TTL, and invalid requests bypass the cache', async () => {
    const memory = createMemoryRankingsCache();
    let reads = 0;
    const writes: number[] = [];
    let attempts = 0;
    const handler = locationsHandler({
        now: () => new Date(`${currentDate}T20:00:00Z`),
        rankingsCache: {
            async get(key) {
                reads++;
                return memory.get(key);
            },
            async set(key, value, ttl) {
                writes.push(ttl);
                await memory.set(key, value, ttl);
            },
        },
        getPage: async () => {
            attempts++;
            if (attempts === 1) throw new SemrushPositionProviderError(429);
            if (attempts === 2) throw new Error('fixture failure');
            return { total: 0, consumedRows: 0, rows: [] };
        },
    });

    assert.equal((await handler(request({ campaignIds: ['43_1'] }))).status, 404);
    assert.equal((await handler(request({ campaignIds: [locations[0].id], currentDate: '2026-11-29' }))).status, 400);
    assert.equal(reads, 0);
    assert.deepEqual(writes, []);
    const load = () => handler(request({ campaignIds: [locations[0].id] }));
    assert.equal((await load()).status, 429);
    assert.equal((await load()).status, 502);
    assert.deepEqual(writes, []);
    assert.equal((await load()).status, 200);
    assert.deepEqual(writes, [21_600]);
    assert.equal((await load()).status, 200);
    assert.equal(attempts, 3);
});

test('rankings still load after cache read and write failures', async () => {
    const result = { total: 0, consumedRows: 0, rows: [] };
    const handler = locationsHandler({
        rankingsCache: {
            get() { throw new Error('fixture read failure'); },
            async set() { throw new Error('fixture write failure'); },
        },
        getPage: async () => result,
    });
    const response = await handler(request({ campaignIds: [locations[0].id] }));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).locations, [
        { campaign: locations[0], rows: [], total: 0, truncated: false },
    ]);
});

test('the campaign business name is read from the campaign and sent as target_business_name', async () => {
    const seen: URL[] = [];
    const mock: typeof fetch = async input => {
        const url = new URL(String(input));
        seen.push(url);
        if (url.pathname.endsWith('/campaigns')) {
            return Response.json({ meta, data: { campaigns: [
                { project_id: 42, campaign_id: '42_7', title: 'HVAC', business_name: '  Fake Heating & Air  ' },
                { project_id: 42, campaign_id: '42_8', title: 'No name', business_name: '' },
            ] } });
        }
        // Shaped like the documented extended overview: the target ranks inside the local pack on the first date.
        return Response.json({ meta: { ...meta, campaign_id: '42_7', channel: 'ORGANIC', date_from: priorDate, date_to: currentDate, total: 1, offset: 0 }, data: [
            { keyword: 'fake local keyword', volume: 120, tracking_points: [
                { date: priorDate, is_crawled: true, position: 3, url: 'https://example.com/corona/', serp_page_features: ['LOCAL_PACK', 'ORG'], serp_features: ['LOCAL_PACK'] },
                { date: currentDate, is_crawled: true, position: 5, url: 'https://example.com/corona/', serp_page_features: ['LOCAL_PACK', 'ORG'], serp_features: ['ORG'] },
            ] },
        ] });
    };
    const campaigns = await getSemrushCampaigns(config, mock);
    assert.deepEqual(campaigns.map(item => item.businessName), ['Fake Heating & Air', null]);
    const result = await getSemrushPositionPage(config, {
        campaignId: '42_7', priorDate, currentDate, offset: 0, businessName: campaigns[0].businessName,
    }, mock);
    assert.equal(seen.at(-1)?.searchParams.get('target_business_name'), 'Fake Heating & Air');
    assert.deepEqual(result.rows, [{ keyword: 'fake local keyword', priorLocalPack: true, localPack: false, volume: 120, history: [{ date: priorDate, position: 3 }, { date: currentDate, position: 5 }], priorPosition: 3, position: 5, movement: -2, url: 'https://example.com/corona/' }]);
    await getSemrushPositionPage(config, { campaignId: '42_7', priorDate, currentDate, offset: 0, businessName: null }, mock);
    assert.equal(seen.at(-1)?.searchParams.has('target_business_name'), false);
});

test('rankings use the campaign business name, then the client name, and cache separately by name', async () => {
    const memory = createMemoryRankingsCache();
    const names: Array<string | null | undefined> = [];
    const handler = locationsHandler({
        listCampaigns: async () => [{ ...locations[0], businessName: 'Saved Name' }, locations[1]],
        clientName: async () => 'Client Name',
        rankingsCache: memory,
        getPage: async (_connection, input) => {
            names.push(input.businessName);
            return { total: 0, consumedRows: 0, rows: [] };
        },
    });
    const response = await handler(request({ campaignIds: [locations[0].id, locations[1].id] }));
    assert.equal(response.status, 200);
    assert.deepEqual(names, ['Saved Name', 'Client Name']);
});
