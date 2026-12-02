import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';

import { GET as cronGet, POST as cronPost } from '@/app/api/cron/site-crawl-resume/route';
import { createSiteCrawlKickHandler } from './kick-route';
import { parseRobots } from './robots';
import { drainSiteCrawlRun, formatBackgroundSliceError, handoffSiteCrawlSlice, shouldChainSiteCrawl, SITE_CRAWL_SLICE_MS } from './drain';
import { siteCrawlPollAction } from './run-status';
import type { SiteCrawlRun } from '@/lib/types';

const scope = { runId: 'run', orgId: 'org', clientId: 'client' };
const run = { id: scope.runId, status: 'running', urlLimit: 10 } as SiteCrawlRun;

function worker() {
    let time = 0;
    let token: string | undefined;
    let expires = 0;
    const admin = {
        from: () => ({
            select() { return this; },
            eq() { return this; },
            async maybeSingle() {
                return { data: { id: run.id, status: run.status, url_limit: run.urlLimit }, error: null };
            },
        }),
        async rpc(name: string, args: { p_token: string; p_renew?: boolean }) {
            if (name === 'release_site_crawl_run_worker') {
                if (args.p_token === token) token = undefined;
                return { data: null, error: null };
            }
            const acquired = args.p_renew ? token === args.p_token && expires > time : !token || expires <= time;
            if (acquired) {
                token = args.p_token;
                expires = time + 90_000;
            }
            return { data: acquired, error: null };
        },
    } as unknown as SupabaseClient;

    return {
        admin,
        now: () => time,
        advance: (ms: number) => { time += ms; },
    };
}

test('drain stops at the time budget and releases the lease for the next slice', async () => {
    const fake = worker();
    const processBatch = async () => {
        fake.advance(5);
        return { run, processed: 1 };
    };
    const drain = () => drainSiteCrawlRun(fake.admin, { ...scope, budgetMs: 10 }, { now: fake.now, processBatch });
    assert.equal((await drain()).processed, 2);
    assert.equal((await drain()).processed, 2);
});

test('concurrent drain skips an owned lease and can take over an expired lease', async () => {
    const fake = worker();
    let finish!: () => void;
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const first = drainSiteCrawlRun(fake.admin, { ...scope, budgetMs: 1 }, {
        now: fake.now,
        processBatch: async () => {
            started();
            await new Promise<void>(resolve => { finish = resolve; });
            return { run, processed: 1 };
        },
    });
    await entered;
    const drain = () => drainSiteCrawlRun(fake.admin, { ...scope, budgetMs: 1 }, {
        now: fake.now,
        processBatch: async () => ({ run, processed: 0 }),
    });
    assert.equal((await drain()).skipped, 'already_running');
    fake.advance(90_001);
    assert.equal((await drain()).skipped, undefined);
    finish();
    await first;
});

test('drain stops on no progress and enforces the chain depth cap', async () => {
    const fake = worker();
    let batches = 0;
    const result = await drainSiteCrawlRun(fake.admin, { ...scope, budgetMs: 10 }, {
        now: fake.now,
        processBatch: async () => {
            batches += 1;
            return { run, processed: 0 };
        },
    });
    assert.equal(batches, 1);
    assert.equal(shouldChainSiteCrawl(result, 0), false);
    assert.equal(shouldChainSiteCrawl({ ...result, processed: 1, stop: 'slice_limit' }, 0), true);
    assert.equal(shouldChainSiteCrawl({ ...result, processed: 1, stop: 'slice_limit' }, 20), false);
});

test('polling stops when hidden or finished and only kicks stale runs', () => {
    const now = Date.parse('2026-12-01T15:00:00Z');
    const active = { ...run, updatedAt: '2026-12-01T14:59:59Z' };
    const stale = { ...active, lastProgressAt: '2026-12-01T14:56:00Z' };
    assert.equal(siteCrawlPollAction(active, false, now), 'stop');
    assert.equal(siteCrawlPollAction({ ...active, status: 'completed' }, true, now), 'stop');
    assert.equal(siteCrawlPollAction(active, true, now), 'poll');
    assert.equal(siteCrawlPollAction(stale, true, now), 'kick');
    assert.equal(siteCrawlPollAction(stale, true, now, now - 4_000), 'poll');
});

test('a slice settles at most 90 targets even with remaining time', async () => {
    const fake = worker();
    const result = await drainSiteCrawlRun(fake.admin, { ...scope, budgetMs: 10 }, {
        now: fake.now,
        processBatch: async () => ({ run, processed: 1 }),
    });
    assert.equal(result.processed, 90);
    assert.equal(result.stop, 'slice_limit');
});

test('resuming after a snapshot write reuses the snapshot and settles the stored target', async () => {
    const row = {
        id: scope.runId, organization_id: scope.orgId, client_id: scope.clientId, status: 'running',
        seed_url: 'https://example.com/', url_limit: 10,
        robots_rules: parseRobots('User-agent: *\nDisallow: /'),
    };
    const target = {
        id: 'target', raw_url: row.seed_url, normalized_url: row.seed_url,
        status: 'queued', discovery_sources: ['seed'],
    };
    let snapshot: Record<string, unknown> | undefined;
    let snapshotInsertions = 0;
    let snapshotReads = 0;
    let attempts = 0;
    let targetLeaseToken: string;
    let persistedWorkerToken: string | undefined;
    const admin = {
        async rpc(name: string, args: { p_token: string; p_renew: boolean; p_lease_token: string }) {
            switch (name) {
                case 'claim_site_crawl_run_worker':
                    if (args.p_renew ? args.p_token !== persistedWorkerToken : persistedWorkerToken !== undefined) {
                        return { data: false };
                    }
                    persistedWorkerToken = args.p_token;
                    return { data: true };
                case 'release_site_crawl_run_worker':
                    if (args.p_token === persistedWorkerToken) persistedWorkerToken = undefined;
                    return { data: null };
                case 'claim_site_crawl_targets':
                    attempts += 1;
                    targetLeaseToken = args.p_lease_token;
                    target.status = 'processing';
                    return { data: [target] };
                case 'ensure_site_page_url':
                    return { data: { id: 'url', site_page_id: 'page' } };
                default: assert.fail(`Unexpected RPC ${name}`);
            }
        },
        from(table: string) {
            let pending: Record<string, unknown> | undefined;
            let leaseFilter: unknown;
            return {
                select() { return this; },
                eq(key: string, value: unknown) {
                    if (key === 'lease_token') leaseFilter = value;
                    return this;
                },
                contains() { return { count: 0 }; },
                neq() { return this; },
                update(values: Record<string, unknown>) { pending = values; return this; },
                insert(values: Record<string, unknown>) { pending = values; return this; },
                async maybeSingle() {
                    if (table === 'site_crawl_runs') return { data: { ...row } };
                    if (table === 'site_page_snapshots') {
                        snapshotReads += 1;
                        return { data: snapshot };
                    }
                    assert.equal(table, 'site_crawl_targets');
                    assert.equal(leaseFilter, targetLeaseToken);
                    if (attempts === 1) return { error: new Error('Interrupted before target settled') };
                    Object.assign(target, pending);
                    return { data: { id: target.id } };
                },
                async single() {
                    if (table === 'site_page_snapshots') {
                        assert.equal(snapshot, undefined);
                        snapshotInsertions += 1;
                        snapshot = { ...pending, id: 'snapshot' };
                        return { data: snapshot };
                    }
                    assert.equal(table, 'site_crawl_runs');
                    Object.assign(row, pending);
                    return { data: { ...row } };
                },
                then(resolve: (value: unknown) => void) {
                    resolve(table === 'site_crawl_targets' ? { data: [target] } : { count: 1 });
                },
            };
        },
    } as unknown as SupabaseClient;
    const drain = () => drainSiteCrawlRun(admin, { ...scope, budgetMs: 45_000 });
    await assert.rejects(drain, /Interrupted before target settled/);
    assert.equal(target.status, 'processing');
    // The fake claim RPC returns the interrupted target once its target lease expires.
    const resumed = await drain();
    assert.equal(resumed.run.status, 'completed');
    assert.equal(resumed.run.processedCount, 1);
    assert.equal(snapshotReads, 2);
    assert.equal(snapshotInsertions, 1);
    assert.equal(target.status, 'completed');
});

test('both cron entry points reject requests without a bearer', async () => {
    const url = 'https://example.com/api/cron/site-crawl-resume';
    assert.equal((await cronGet(new Request(url))).status, 401);
    assert.equal((await cronPost(new Request(url, { method: 'POST' }))).status, 401);
});

test('the kick handler rejects viewers before running a slice', async () => {
    const clientId = '11111111-1111-4111-8111-111111111111';
    const runId = '22222222-2222-4222-8222-222222222222';
    const kick = createSiteCrawlKickHandler(async id => {
        assert.equal(id, clientId);
        return { ok: true, userId: 'user', actorName: 'Viewer', organizationId: 'org', clientId, role: 'viewer' };
    });
    const response = await kick(new Request(`https://example.com/api/site-crawl/runs/${runId}/process`, {
        method: 'POST', body: JSON.stringify({ clientId }),
    }), { params: Promise.resolve({ runId }) });
    assert.equal(response.status, 403);
});

test('the worker migration is mirrored in schema.sql', () => {
    const migration = readFileSync(new URL('../../migrations/159_site_crawl_run_worker.sql', import.meta.url), 'utf8');
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    assert.ok(schema.includes(migration));
});

test('the 200-second slice leaves room for a worst-case page and handoff', () => {
    assert.equal(SITE_CRAWL_SLICE_MS, 200_000);
    assert.ok(SITE_CRAWL_SLICE_MS + 60_000 + 10_000 < 300_000);
});

test('handoff rejection logs status and diagnostics with credentials removed', async t => {
    const secret = 'fake-cron-bearer';
    const log = t.mock.method(console, 'error', () => {});
    t.mock.method(globalThis, 'fetch', async () => new Response(
        `Loop\n detected\x00 Authorization: Bearer ${secret} https://example.com/path?token=fake-query-secret`,
        { status: 508, headers: { 'x-vercel-error': 'INFINITE_LOOP' } },
    ));

    await handoffSiteCrawlSlice(new URL('https://example.com/resume'), secret);
    assert.equal(log.mock.callCount(), 1);
    const [line] = log.mock.calls[0].arguments;
    assert.match(line, /status=508 vercelError=INFINITE_LOOP hint=Loop detected/);
    assert.doesNotMatch(line, /fake-cron-bearer|fake-query-secret|Authorization|[\r\n]/i);
});

test('background slice diagnostics include the error message and redact the cron secret', t => {
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'fake-background-secret';
    t.after(() => {
        if (previous === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = previous;
    });
    assert.equal(formatBackgroundSliceError(new Error('lease expired fake-background-secret')),
        '[site-crawl] background slice failed lease expired [redacted]');
    // The formatter also handles non-Error rejections.
    assert.equal(formatBackgroundSliceError('lease expired'), '[site-crawl] background slice failed lease expired');
});
