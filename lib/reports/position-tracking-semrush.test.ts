import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    getSemrushCampaigns, getSemrushDates, getSemrushPositionPage, SemrushPositionProviderError,
} from './position-tracking-semrush-provider';
import { createSemrushPositionTrackingHandler } from './position-tracking-semrush-route';
import { semrushPositionCsv, type SemrushPositionPage } from './position-tracking-semrush';

const team = '00000000-0000-4000-8000-000000000001';
const client = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const config = { apiKey: 'fixture-key', projectId: '42' };
const campaign = { id: '42_7', title: 'HVAC', trackedTarget: 'example.com', engine: 'GOOGLE', device: 'MOBILE', location: 'Corona, California', language: 'en' };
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
            { keyword: 'heating fall', tracking_points: [
                { date: priorDate, is_crawled: true, position: 0 },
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
        { keyword: '=example', priorPosition: 8, position: 5, movement: 3, url: 'https://example.com/furnace' },
        { keyword: 'heating fall', priorPosition: null, position: null, movement: null, url: null },
    ] });
    const csv = semrushPositionCsv([{ campaign, priorDate, currentDate, offset: 25, nextOffset: null, total: 33, rows: result.rows }], 'Demo');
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
        body: JSON.stringify({ action: 'positions', team, client, campaignIds: [campaign.id], priorDate, currentDate, offset: 0, ...override }),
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
            assert.deepEqual(input, { campaignId: campaign.id, priorDate, currentDate, offset: 0 });
            charged += 1;
            return { total: 28, rows: Array.from({ length: 25 }, () => ({ keyword: 'x', position: 2, priorPosition: 3, movement: 1, url: null })), consumedRows: 25 };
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
    assert.equal((await handler(request({ offset: 1000 }))).status, 400);
    assert.equal((await handler(request({ offset: 1 }))).status, 400);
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
    assert.equal(result.pages.length, 1);
    assert.equal(result.pages[0].rows.length, 25);
    assert.equal(result.nextOffset, 25);
    assert.equal(charged, 1);
});

test('Semrush is the default source; provider calls remain explicit and the unit ceiling is displayed', () => {
    const shell = readFileSync(new URL('../../components/reports/PositionTrackingReport.tsx', import.meta.url), 'utf8');
    const component = readFileSync(new URL('../../components/reports/SemrushPositionTracking.tsx', import.meta.url), 'utf8');
    const route = readFileSync(new URL('../../app/api/reports/position-tracking/semrush/route.ts', import.meta.url), 'utf8');
    assert.match(shell, /useState<[^>]+>\('semrush'\)/);
    for (const action of ['campaigns', 'dates', 'positions']) assert.match(component, new RegExp(`onClick=\\{\\(\\) => void request\\('${action}'`));
    assert.match(component, /uses some of your Semrush allowance, up to \{maxUnits\} per page/);
    assert.match(route, /export const POST/);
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

test('positions request only two of four locations, page in project order, and export both', async () => {
    const seen: string[] = [];
    const handler = locationsHandler({
        getPage: async (connection, input) => {
            assert.deepEqual(connection, config);
            assert.deepEqual([input.priorDate, input.currentDate], [priorDate, currentDate]);
            seen.push(input.campaignId);
            const total = input.campaignId === '42_3' ? (input.offset === 975 ? 1100 : 26) : 1;
            const consumedRows = Math.max(0, Math.min(25, total - input.offset));
            return { total, consumedRows, rows: Array.from({ length: consumedRows }, () => ({
                keyword: input.campaignId, position: 2, priorPosition: 3, movement: 1, url: null,
            })) };
        },
    });

    for (const [offset, nextOffset] of [[0, 25], [25, null], [975, null]]) {
        seen.length = 0;
        const response = await handler(request({ campaignIds: selectedIds, offset }));
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.deepEqual(
            { state: result.state, priorDate: result.priorDate, currentDate: result.currentDate, offset: result.offset, nextOffset: result.nextOffset },
            { state: 'positions', priorDate, currentDate, offset, nextOffset },
        );
        const pages = result.pages as SemrushPositionPage[];
        assert.deepEqual(pages.map(page => page.campaign), selectedLocations);
        assert.ok(pages.every(page => page.offset === offset));
        assert.deepEqual(seen, selectedLocations.map(location => location.id));
        if (offset === 0) {
            const [header, ...rows] = semrushPositionCsv(pages, 'Demo').trimEnd().split(/\r?\n/);
            assert.equal(header, semrushPositionCsv([pages[0]], 'Demo').split(/\r?\n/)[0]);
            assert.ok(header.split(',').includes('Location'));
            assert.deepEqual(rows, pages.flatMap(page => semrushPositionCsv([page], 'Demo').trimEnd().split(/\r?\n/).slice(1)));
            for (const location of selectedLocations) {
                assert.ok(rows.some(row => row.includes(`,"${location.location}",en,`) && row.includes(`,${location.id},3,2,`)));
            }
        }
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
