import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { runGscAiBackfill } from '@/lib/supabase/gsc-ai-backfill';
import { GSC_AI_START_DATE, type GscAiFact } from './ai-scope';
import { dateOffset } from './history';

function fakeBackfill(ids = ['first']) {
    const property = (id: string) => `sc-domain:${id}.test`;
    const key = (id: string, date: string) => `org/${id}/${property(id)}/${date}`;
    const snapshots = new Map<string, string>();
    const facts = new Map<string, GscAiFact[]>();
    const tokenCalls: string[] = [];
    const requests: { id: string; start: string; end: string }[] = [];
    const coverageOffsets: string[] = [];
    const state = {
        staleCoverage: false,
        tokenFailure: '',
        mismatchedProperty: '',
        httpStatus: new Map<string, number>(),
        onMonth: () => {},
        onWrite: () => {},
    };
    const admin = createClient('https://db.example.test', 'fake-key', {
        global: {
            fetch: async (input, init) => {
                const url = new URL(String(input));
                const params = url.searchParams;
                switch (url.pathname) {
                    case '/rest/v1/client_integrations':
                        return Response.json(ids.map(id => ({ organization_id: 'org', client_id: id, property: property(id) })));
                    case '/rest/v1/gsc_ai_daily_snapshots': {
                        assert.ok(init?.signal instanceof AbortSignal);
                        const id = params.get('client_id')?.replace('eq.', '') ?? '';
                        assert.equal(params.get('organization_id'), 'eq.org');
                        assert.equal(params.get('property'), `eq.${property(id)}`);
                        assert.equal(params.getAll('data_date')[0], `gte.${GSC_AI_START_DATE}`);
                        const through = params.getAll('data_date')[1].replace('lte.', '');
                        const offset = params.get('offset') ?? '0';
                        coverageOffsets.push(offset);
                        if (state.staleCoverage) return Response.json([]);
                        return Response.json([...snapshots.keys()].sort()
                            .filter(value => value.startsWith(`org/${id}/${property(id)}/`))
                            .map(value => value.slice(-10)).filter(date => date <= through)
                            .slice(Number(offset), Number(offset) + Number(params.get('limit')))
                            .map(data_date => ({ data_date })));
                    }
                    case '/rest/v1/rpc/replace_gsc_ai_day': {
                        assert.ok(init?.signal instanceof AbortSignal);
                        const day = JSON.parse(String(init?.body));
                        assert.equal(day.p_organization_id, 'org');
                        assert.equal(day.p_property, property(day.p_client_id));
                        const dayKey = key(day.p_client_id, day.p_date);
                        if ((snapshots.get(dayKey) ?? '') > day.p_fetched_at) return Response.json(false);
                        snapshots.set(dayKey, day.p_fetched_at);
                        facts.set(dayKey, day.p_facts);
                        state.onWrite();
                        return Response.json(true);
                    }
                    default:
                        throw new Error(`Unexpected mock request ${url.pathname}`);
                }
            },
        },
    });
    const deps = {
        createAdminClient: () => admin,
        getGoogleAccessToken: async (id: string, service: string) => {
            assert.equal(service, 'gsc');
            tokenCalls.push(id);
            if (id === state.tokenFailure) throw new Error('Private token error');
            return { token: 'fake-token', creds: { site_url: property(id === state.mismatchedProperty ? 'old' : id) } };
        },
        fetch: (async (input, init) => {
            assert.ok(init?.signal instanceof AbortSignal);
            const encodedProperty = new URL(String(input)).pathname.split('/')[4];
            const id = decodeURIComponent(encodedProperty).match(/^sc-domain:(.+)\.test$/)?.[1] ?? '';
            assert.ok(ids.includes(id));
            const body = JSON.parse(String(init?.body));
            assert.equal(body.scope, 'generativeAi');
            assert.equal(body.type, 'web');
            assert.equal(body.dataState, 'final');
            assert.equal(body.startDate.slice(0, 7), body.endDate.slice(0, 7));
            requests.push({ id, start: body.startDate, end: body.endDate });
            const status = state.httpStatus.get(id);
            if (status) return new Response('Private API error', { status });
            if (body.dimensions.length === 1) {
                state.onMonth();
                return Response.json({ rows: [{ keys: [body.startDate], clicks: 1, impressions: 3 }] });
            }
            return Response.json({});
        }) satisfies typeof fetch,
    };
    const run = (budgetMs = 200_000, now = new Date('2026-08-04T12:00:00Z')) => runGscAiBackfill({ budgetMs, now }, deps);
    return { run, snapshots, facts, key, tokenCalls, requests, coverageOffsets, state };
}

test('starts only months with enough budget, then resumes from the oldest missing date', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-04T12:00:00Z') });
    const fake = fakeBackfill();
    fake.state.onMonth = () => t.mock.timers.tick(25_000);
    assert.deepEqual(await fake.run(65_000), {
        properties: 1, filled: 0, remaining: 1, daysWritten: 44, rowsWritten: 2, quotaPaused: false, failed: 0,
    });
    assert.deepEqual(fake.requests.map(({ start, end }) => [start, end]), [
        ['2026-05-18', '2026-05-31'], ['2026-05-18', '2026-05-31'],
        ['2026-06-01', '2026-06-30'], ['2026-06-01', '2026-06-30'],
    ]);
    assert.deepEqual(fake.facts.get(fake.key('first', '2026-05-19')), []);
    fake.requests.length = 0;
    assert.deepEqual(await fake.run(), {
        properties: 1, filled: 1, remaining: 0, daysWritten: 32, rowsWritten: 2, quotaPaused: false, failed: 0,
    });
    assert.deepEqual(fake.requests.map(({ start, end }) => [start, end]), [
        ['2026-07-01', '2026-07-31'], ['2026-07-01', '2026-07-31'],
        ['2026-08-01', '2026-08-01'], ['2026-08-01', '2026-08-01'],
    ]);
});

test('overlapping coverage reads can replay the same month without duplicate snapshots or facts', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-05-24T12:00:00Z') });
    const fake = fakeBackfill();
    fake.state.staleCoverage = true;
    const now = new Date();
    const result = await fake.run(60_000, now);
    const snapshots = structuredClone(fake.snapshots);
    const facts = structuredClone(fake.facts);
    assert.equal(result.daysWritten, 4);
    assert.deepEqual(await fake.run(60_000, now), result);
    assert.deepEqual(fake.snapshots, snapshots);
    assert.deepEqual(fake.facts, facts);
    assert.equal(fake.requests.length, 4);
});

test('a deadline during writes keeps completed days and resumes at the first unwritten day', async t => {
    const fake = fakeBackfill();
    const deadline = new AbortController();
    const timeout = AbortSignal.timeout;
    t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 60_000 ? deadline.signal : timeout(ms));
    fake.state.onWrite = () => {
        if (fake.snapshots.size === 2) deadline.abort();
    };
    const now = new Date('2026-05-24T12:00:00Z');
    assert.deepEqual(await fake.run(60_000, now), {
        properties: 1, filled: 0, remaining: 1, daysWritten: 2, rowsWritten: 1, quotaPaused: false, failed: 0,
    });
    fake.requests.length = 0;
    assert.deepEqual(await fake.run(65_000, now), {
        properties: 1, filled: 1, remaining: 0, daysWritten: 2, rowsWritten: 1, quotaPaused: false, failed: 0,
    });
    assert.deepEqual(fake.requests.map(request => request.start), ['2026-05-20', '2026-05-20']);
});

test('complete coverage paginates snapshots and makes no Google requests or token lookups', async () => {
    const ids = ['first', 'second'];
    const fake = fakeBackfill(ids);
    for (const id of ids) {
        for (let day = GSC_AI_START_DATE; day <= '2027-10-01'; day = dateOffset(day, 1)) {
            fake.snapshots.set(fake.key(id, day), '2027-10-04T12:00:00Z');
        }
    }
    assert.deepEqual(await fake.run(200_000, new Date('2027-10-04T12:00:00Z')), {
        properties: 2, filled: 2, remaining: 0, daysWritten: 0, rowsWritten: 0, quotaPaused: false, failed: 0,
    });
    assert.deepEqual(fake.coverageOffsets, ['0', '500', '0', '500']);
    assert.deepEqual(fake.requests, []);
    assert.deepEqual(fake.tokenCalls, []);
});

test('processes the globally oldest missing span and clamps it to the last missing day in its month', async () => {
    const fake = fakeBackfill(['first', 'second']);
    for (let day = GSC_AI_START_DATE; day <= '2026-05-31'; day = dateOffset(day, 1)) {
        fake.snapshots.set(fake.key('first', day), '2026-06-05T12:00:00Z');
    }
    fake.snapshots.set(fake.key('second', '2026-05-31'), '2026-06-05T12:00:00Z');
    const result = await fake.run(60_000, new Date('2026-06-05T12:00:00Z'));
    assert.deepEqual(fake.requests.filter((_, index) => index % 2 === 0), [
        { id: 'second', start: '2026-05-18', end: '2026-05-30' },
        { id: 'first', start: '2026-06-01', end: '2026-06-02' },
        { id: 'second', start: '2026-06-01', end: '2026-06-02' },
    ]);
    assert.equal(result.filled, 2);
});

test('quota pauses the whole run', async () => {
    const fake = fakeBackfill(['first', 'second']);
    fake.state.httpStatus.set('first', 429);
    assert.deepEqual(await fake.run(), {
        properties: 2, filled: 0, remaining: 2, daysWritten: 0, rowsWritten: 0, quotaPaused: true, failed: 0,
    });
    assert.deepEqual(fake.tokenCalls, ['first']);
    assert.equal(fake.requests.length, 1);
});

test('a token failure, property switch, or non-quota HTTP error skips that property for the invocation', async () => {
    const fake = fakeBackfill(['first', 'switched', 'http', 'healthy']);
    fake.state.tokenFailure = 'first';
    fake.state.mismatchedProperty = 'switched';
    fake.state.httpStatus.set('http', 500);
    const result = await fake.run();
    assert.deepEqual(result, {
        properties: 4, filled: 1, remaining: 3, daysWritten: 76, rowsWritten: 4, quotaPaused: false, failed: 3,
    });
    assert.deepEqual(fake.tokenCalls, ['first', 'switched', 'http', 'healthy']);
    assert.deepEqual(fake.requests.map(request => request.id), ['http', ...Array(8).fill('healthy')]);
});
