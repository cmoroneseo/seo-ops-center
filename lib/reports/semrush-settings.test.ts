import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { listSemrushProjects } from './position-tracking-semrush-provider';
import { createSemrushSettingsHandler, parseSemrushProjectId, semrushApiKeyForOrganization } from './semrush-settings.ts';

const team = '11111111-1111-4111-8111-111111111111';
const otherTeam = '22222222-2222-4222-8222-222222222222';
const client = '33333333-3333-4333-8333-333333333333';
const userId = '44444444-4444-4444-8444-444444444444';
const base = 'https://example.test/api/integrations/semrush';
const scope = { organizationId: team, clientId: client, userId };

test('only the authorized organization receives a server-only Semrush key', () => {
    const env = { SEMRUSH_ORGANIZATION_ID: team, SEMRUSH_API_KEY: 'test-key' };
    assert.equal(semrushApiKeyForOrganization(team, env), 'test-key');
    assert.equal(semrushApiKeyForOrganization(otherTeam, env), null);
    assert.equal(semrushApiKeyForOrganization(team, { SEMRUSH_API_KEY: 'test-key' }), null);
    assert.equal(semrushApiKeyForOrganization(team, { ...env, SEMRUSH_API_KEY: 'a\r\nb' }), null);
});

test('project settings validate the numeric project ID, not a URL or campaign', () => {
    assert.equal(parseSemrushProjectId(' 1234 '), '1234');
    for (const invalid of [0, '0', '1234_5678', 'https://semrush.com/projects/1234', '1e3', '9'.repeat(21)]) {
        assert.equal(parseSemrushProjectId(invalid), null);
    }
});

test('settings never echo the API key or trust a cross-organization write', async () => {
    const saved: unknown[] = [];
    const handler = createSemrushSettingsHandler({
        authorize: async (clientId, organizationId) => clientId === client && organizationId === team
            ? { ok: true, ...scope } : { ok: false, status: 403, error: 'Forbidden' },
        read: async () => ({ projectId: '1234', accountConfigured: true, apiKey: 'do-not-return' }),
        listProjects: async () => assert.fail('Settings GET does not list projects'),
        save: async (authorized, projectId) => { saved.push({ ...authorized, projectId }); return true; },
    });
    const get = await handler.GET(new Request(base + '?client=' + client + '&team=' + team));
    assert.equal(get.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await get.json(), { projectId: '1234', accountConfigured: true });
    function put(body: object, origin = 'https://example.test') {
        return handler.PUT(new Request(base, { method: 'PUT', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify(body) }));
    }
    const input = { client, team, projectId: '1234' };
    assert.equal((await put({ ...input, team: otherTeam })).status, 403);
    assert.equal((await put(input, 'https://other.example')).status, 403);
    assert.equal((await put({ ...input, apiKey: 'dont-save' })).status, 400);
    assert.equal((await put({ ...input, projectId: '1234_5678' })).status, 400);
    assert.deepEqual(saved, []);
    assert.deepEqual(await (await put(input)).json(), { projectId: '1234' });
    assert.deepEqual(saved, [{ ...scope, projectId: '1234' }]);
});

test('the migration preserves existing integration services and allows the Semrush project mapping', async () => {
    const db = new PGlite();
    try {
        await db.exec(`create table public.client_integrations (
            service text constraint client_integrations_service_check check (service in ('ga4','gsc','gbp','ahrefs','bing','gtm')),
            credentials jsonb not null
        );
        insert into public.client_integrations values ('gsc', '{"site_url":"sc-domain:example.test"}');`);
        const migration = readFileSync(new URL('../../migrations/161_semrush_position_tracking.sql', import.meta.url), 'utf8');
        assert(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').includes(migration.trim()));
        await db.exec(migration);
        await db.query('insert into public.client_integrations values ($1, $2)', ['semrush', { project_id: '1234' }]);
        const { rows } = await db.query('select service, credentials from public.client_integrations order by service');
        assert.deepEqual(rows, [
            { service: 'gsc', credentials: { site_url: 'sc-domain:example.test' } },
            { service: 'semrush', credentials: { project_id: '1234' } },
        ]);
        await assert.rejects(db.query('insert into public.client_integrations values ($1, $2)', ['unknown', {}]), /check constraint/);
    } finally {
        await db.close();
    }
});

test('project list uses the authorized scope and returns null for a missing key or a provider failure', async () => {
    const apiKey = 'fake-project-key';
    let configured = true;
    let fail = false;
    let calls = 0;
    const fakeFetch: typeof fetch = async (input, init) => {
        calls++;
        assert.equal(String(input), 'https://api.semrush.com/apis/v4/projects/v1/projects?scope=ALL&limit=1000&offset=0');
        assert.ok(!String(input).includes(apiKey));
        assert.equal(new Headers(init?.headers).get('authorization'), `Apikey ${apiKey}`);
        assert.equal(init?.method, 'GET');
        assert.equal(init?.redirect, 'error');
        assert.ok(init?.signal instanceof AbortSignal);
        if (fail) return Response.json({ meta: { success: true, status_code: 403 }, error: apiKey });
        return Response.json({
            meta: { success: true, status_code: 200 },
            data: [
                { project_id: 41, project_name: 'Fake A', domain: 'a.example.test', tools: [{ name: 'site_audit' }] },
                { project_id: '42', project_name: 'Fake Z', domain: 'z.example.test', tools: [{ name: 'position_tracking' }] },
                { project_id: 43, project_name: 'Fake B', domain: 'b.example.test', tools: [{ name: 'position_tracking' }] },
                ...['0', '00044', '12345678901234567', ' 45 ', '46_1', 47.1, true].map(project_id => ({
                    project_id, project_name: 'Invalid fake ID', domain: 'invalid.example.test',
                })),
            ],
        });
    };
    const handler = createSemrushSettingsHandler({
        authorize: async (_client, organizationId) => organizationId === team
            ? { ok: true, ...scope } : { ok: false, status: 403, error: 'Forbidden' },
        read: async () => assert.fail('Listing does not require a saved project ID'),
        save: async () => assert.fail('Listing is read-only'),
        listProjects: async authorized => {
            assert.deepEqual(authorized, scope);
            return configured ? listSemrushProjects(apiKey, fakeFetch) : null;
        },
    });
    const list = (organizationId = team) => handler.GET(new Request(`${base}?client=${client}&team=${organizationId}&list=projects`));
    assert.equal((await list(otherTeam)).status, 403);
    assert.equal(calls, 0);
    const response = await list();
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), { projects: [
        { id: '43', name: 'Fake B', domain: 'b.example.test', hasPositionTracking: true },
        { id: '42', name: 'Fake Z', domain: 'z.example.test', hasPositionTracking: true },
        { id: '41', name: 'Fake A', domain: 'a.example.test', hasPositionTracking: false },
    ] });
    assert.equal(calls, 1);
    fail = true;
    assert.deepEqual(await (await list()).json(), { projects: null });
    assert.equal(calls, 2);
    configured = false;
    assert.deepEqual(await (await list()).json(), { projects: null });
    assert.equal(calls, 2);
});
