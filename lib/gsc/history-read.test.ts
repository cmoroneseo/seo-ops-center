import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSavedOnly, readGscHistory, type GscHistoryReadDeps } from './history-read';

type Call = [table: string, method: string, args: unknown[]];
type Result = { data: unknown; error: unknown };

const ORG = 'org-1';
const CLIENT = 'client-1';
const PROPERTY = 'sc-domain:example.com';
const DAYS = [
    { id: 'd1', data_date: '2026-11-01', imported_at: '2026-11-04T10:00:00Z', page_limited: false, query_limited: false, is_incomplete: false },
    { id: 'd2', data_date: '2026-11-02', imported_at: '2026-11-05T10:00:00Z', page_limited: false, query_limited: false, is_incomplete: false },
];
const FACTS = [{ id: 1, day_id: 'd1', page: '', query: '', clicks: 12, impressions: 300, position: 8 }];

// Records every query-builder call so a test can assert the exact reads made.
function fakeAdmin(tables: Record<string, Result>, calls: Call[]) {
    return {
        from(table: string) {
            calls.push([table, 'from', []]);
            const result = tables[table] ?? { data: null, error: null };
            const builder: unknown = new Proxy({}, {
                get(_target, prop) {
                    if (prop === 'then') {
                        return (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
                            Promise.resolve(result).then(resolve, reject);
                    }
                    if (prop === 'maybeSingle') {
                        return () => {
                            calls.push([table, 'maybeSingle', []]);
                            return Promise.resolve(result);
                        };
                    }
                    return (...args: unknown[]) => {
                        calls.push([table, String(prop), args]);
                        return builder;
                    };
                },
            });
            return builder;
        },
    };
}

function harness(options: {
    auth?: Awaited<ReturnType<GscHistoryReadDeps['authorize']>>;
    days?: typeof DAYS;
    lastSyncedAt?: string | null;
} = {}) {
    const calls: Call[] = [];
    const scheduled: [string, string][] = [];
    const authorized: (string | null)[] = [];
    let adminCreated = 0;
    const days = options.days ?? DAYS;
    const deps: GscHistoryReadDeps = {
        authorize: async clientId => {
            authorized.push(clientId);
            return options.auth ?? { ok: true, organizationId: ORG, clientId: CLIENT };
        },
        admin: () => {
            adminCreated++;
            return fakeAdmin({
                client_integrations: {
                    data: { site_url: PROPERTY, sync_status: 'active', error_message: null, last_synced_at: options.lastSyncedAt ?? null },
                    error: null,
                },
                gsc_history_days: { data: days, error: null },
                gsc_history_facts: { data: FACTS, error: null },
            }, calls) as unknown as ReturnType<GscHistoryReadDeps['admin']>;
        },
        scheduleSync: (organizationId, clientId) => { scheduled.push([organizationId, clientId]); },
    };
    return { deps, calls, scheduled, authorized, adminCount: () => adminCreated };
}

function url(query: Record<string, string>) {
    return 'http://localhost/api/integrations/google/gsc/history?' + new URLSearchParams({
        clientId: CLIENT, start: '2026-11-01', end: '2026-11-07', grain: 'property', offset: '0', ...query,
    });
}

// The exact reads the handler made on d55fb40e, in order.
function expectedReads(connectionColumns: string, withFacts = true): Call[] {
    return [
        ['client_integrations', 'from', []],
        ['client_integrations', 'select', [connectionColumns]],
        ['client_integrations', 'eq', ['organization_id', ORG]],
        ['client_integrations', 'eq', ['client_id', CLIENT]],
        ['client_integrations', 'eq', ['service', 'gsc']],
        ['client_integrations', 'maybeSingle', []],
        ['gsc_history_days', 'from', []],
        ['gsc_history_days', 'select', ['id,data_date,imported_at,page_limited,query_limited,is_incomplete']],
        ['gsc_history_days', 'eq', ['organization_id', ORG]],
        ['gsc_history_days', 'eq', ['client_id', CLIENT]],
        ['gsc_history_days', 'eq', ['property', PROPERTY]],
        ['gsc_history_days', 'gte', ['data_date', '2026-11-01']],
        ['gsc_history_days', 'lte', ['data_date', '2026-11-07']],
        ['gsc_history_days', 'order', ['data_date']],
        ...(withFacts ? [
            ['gsc_history_facts', 'from', []],
            ['gsc_history_facts', 'select', ['id,day_id,page,query,clicks,impressions,position']],
            ['gsc_history_facts', 'in', ['day_id', ['d1', 'd2']]],
            ['gsc_history_facts', 'eq', ['grain', 'property']],
            ['gsc_history_facts', 'order', ['id']],
            ['gsc_history_facts', 'range', [0, 500]],
        ] as Call[] : []),
    ];
}

const DEFAULT_KEYS = ['connectionHealth', 'coverageNote', 'days', 'end', 'grain', 'missingDates', 'nextOffset', 'property', 'rows', 'start'];
const WRITE_METHODS = new Set(['insert', 'update', 'upsert', 'delete', 'rpc']);

// Any provider call would go through fetch. Record it so a test can prove none happened.
async function withFetchRecorder<T>(run: (fetched: string[]) => Promise<T>): Promise<T> {
    const previous = globalThis.fetch;
    const fetched: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetched.push(String(input instanceof Request ? input.url : input));
        throw new Error('network is not allowed in this test');
    }) as typeof fetch;
    try { return await run(fetched); } finally { globalThis.fetch = previous; }
}

test('saved-only parse is strict: only savedOnly=1 turns it on', () => {
    assert.equal(parseSavedOnly(new URLSearchParams('savedOnly=1')), true);
    for (const value of ['', '0', 'true', 'yes', '01', ' 1', 'TRUE']) {
        assert.equal(parseSavedOnly(new URLSearchParams({ savedOnly: value })), false, JSON.stringify(value));
    }
    assert.equal(parseSavedOnly(new URLSearchParams('clientId=x')), false);
});

test('savedOnly=1 never queues a sync or calls Google, and returns saved rows with freshness', async () => {
    await withFetchRecorder(async fetched => {
        const h = harness({ lastSyncedAt: '2026-11-05T10:00:00Z' });
        const response = await readGscHistory(new Request(url({ savedOnly: '1' })), h.deps);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.deepEqual(h.scheduled, [], 'the sync queue must not be called');
        assert.deepEqual(fetched, [], 'no provider request');
        assert.equal(h.calls.some(([, method]) => WRITE_METHODS.has(method)), false, 'no write of any kind');
        assert.deepEqual(h.calls, expectedReads('site_url:credentials->>site_url,sync_status,error_message,last_synced_at'));
        assert.equal(body.savedOnly, true);
        assert.equal(body.lastSyncedAt, '2026-11-05T10:00:00Z');
        assert.equal(body.latestDataDate, '2026-11-02');
        assert.equal(body.empty, false);
        assert.deepEqual(body.days.map((day: { date: string }) => day.date), ['2026-11-01', '2026-11-02']);
        assert.deepEqual(body.rows.map((row: { clicks: number }) => row.clicks), [12]);
        // Backwards compatible: every default field is still present.
        for (const key of DEFAULT_KEYS) assert.ok(key in body, key);
    });
});

test('savedOnly=1 for another property does not borrow the selected property\'s sync time', async () => {
    await withFetchRecorder(async fetched => {
        const h = harness({ lastSyncedAt: '2026-11-05T10:00:00Z' });
        const body = await (await readGscHistory(new Request(url({ savedOnly: '1', property: 'sc-domain:other.com' })), h.deps)).json();
        assert.equal(body.lastSyncedAt, null);
        assert.deepEqual(h.scheduled, []);
        assert.deepEqual(fetched, []);
    });
});

test('savedOnly=1 with nothing saved says empty and does not invent rows', async () => {
    await withFetchRecorder(async fetched => {
        const h = harness({ days: [] });
        const body = await (await readGscHistory(new Request(url({ savedOnly: '1' })), h.deps)).json();
        assert.deepEqual(h.scheduled, []);
        assert.deepEqual(fetched, []);
        assert.deepEqual(h.calls, expectedReads('site_url:credentials->>site_url,sync_status,error_message,last_synced_at', false));
        assert.equal(body.empty, true);
        assert.equal(body.latestDataDate, null);
        assert.equal(body.lastSyncedAt, null);
        assert.deepEqual(body.rows, []);
        assert.deepEqual(body.days, []);
    });
});

test('without savedOnly the handler is unchanged: same reads, sync queued once, same fields', async () => {
    for (const query of [{}, { savedOnly: '0' }, { savedOnly: 'true' }]) {
        const h = harness({ lastSyncedAt: '2026-11-05T10:00:00Z' });
        const response = await readGscHistory(new Request(url(query)), h.deps);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.deepEqual(h.calls, expectedReads('site_url:credentials->>site_url,sync_status,error_message'), JSON.stringify(query));
        assert.deepEqual(h.scheduled, [[ORG, CLIENT]], 'default still queues the background sync');
        assert.deepEqual(Object.keys(body).sort(), DEFAULT_KEYS, 'default response gains no fields');
        assert.deepEqual(body.rows.map((row: { clicks: number }) => row.clicks), [12]);
    }
    // As before, a property other than the selected one is read without a sync.
    const other = harness();
    await readGscHistory(new Request(url({ property: 'sc-domain:other.com' })), other.deps);
    assert.deepEqual(other.scheduled, []);
});

test('auth and tenant checks reject exactly as before, in both modes, before any read', async () => {
    const rejections = [
        { ok: false as const, status: 401, error: 'Unauthorized' },
        { ok: false as const, status: 403, error: 'Forbidden' },
        { ok: false as const, status: 404, error: 'Client not found' },
        { ok: false as const, status: 400, error: 'Missing clientId' },
    ];
    await withFetchRecorder(async fetched => {
        for (const auth of rejections) {
            const answers = [];
            for (const query of [{}, { savedOnly: '1' }]) {
                const h = harness({ auth });
                const response = await readGscHistory(new Request(url(query)), h.deps);
                assert.deepEqual(h.authorized, [CLIENT], 'the clientId is checked');
                assert.equal(h.adminCount(), 0, 'no database read before authorization');
                assert.deepEqual(h.calls, []);
                assert.deepEqual(h.scheduled, []);
                answers.push({ status: response.status, body: await response.json() });
            }
            assert.deepEqual(answers[0], { status: auth.status, body: { error: auth.error } });
            assert.deepEqual(answers[1], answers[0], 'saved-only rejects the same way');
        }
        assert.deepEqual(fetched, []);
    });
});

test('the route wires the real auth, admin client and sync queue into the shared handler', () => {
    const source = readFileSync(new URL('../../app/api/integrations/google/gsc/history/route.ts', import.meta.url), 'utf8');
    const get = source.slice(source.indexOf('export async function GET'));
    assert.match(get, /readGscHistory\(req, \{/);
    assert.match(get, /authorize: clientId => requireClientOrgMember\(clientId\)/);
    assert.match(get, /admin: createAdminClient/);
    assert.match(get, /scheduleSync: scheduleGscSync/);
});
