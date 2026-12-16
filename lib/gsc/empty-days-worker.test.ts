import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { runGscSyncWorker } from '@/lib/supabase/gsc-background';
import { backgroundHistoryDates, EMPTY_REPULL_DONE } from './background';
import { finalHistoryDate } from './history';

type StoredDay = { id: string; data_date: string; imported_at: string; is_incomplete: boolean; hasFacts: boolean };

/** In-memory stand-in for one property's daily job, stored days, and facts. */
function harness(options: { recentHaveFacts: boolean; cursor?: string | null; emptyImportedAt?: string }) {
    const now = new Date();
    const dates = backgroundHistoryDates(now, 480);
    const finalThrough = finalHistoryDate(now);
    const days: StoredDay[] = dates.map((date, index) => ({
        id: `day-${index}`, data_date: date,
        imported_at: options.emptyImportedAt ?? new Date(now.getTime() - 2 * 86400000).toISOString(),
        is_incomplete: date > finalThrough,
        hasFacts: options.recentHaveFacts && index < 7,
    }));
    const job = { status: 'pending', cursor: options.cursor ?? null as string | null, claims: 0 };
    const fetched: string[] = [];
    const respond = (rows: unknown) => new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
    const admin = createClient('https://db.example.test', 'fake-key', {
        global: {
            fetch: async (input, init) => {
                const url = new URL(String(input));
                const path = url.pathname.replace('/rest/v1/', '');
                const body = init?.body ? JSON.parse(String(init.body)) : null;
                if (path === 'rpc/claim_gsc_sync') {
                    if (job.status !== 'pending' || job.claims > 60) return respond([]);
                    job.status = 'running';
                    job.claims += 1;
                    return respond([{
                        id: 'job-1', organization_id: 'org', client_id: 'client-1', property: 'sc-domain:example.test',
                        attempts: 1, lease_token: 'lease', cursor_date: job.cursor,
                    }]);
                }
                if (path === 'gsc_history_days') {
                    return respond(days.map(({ id, data_date, imported_at, is_incomplete }) => ({ id, data_date, imported_at, is_incomplete })));
                }
                if (path === 'gsc_history_facts') {
                    const filter = url.searchParams.get('day_id') ?? '';
                    const ids = new Set(filter.replace(/^in\.\(/, '').replace(/\)$/, '').split(',').map(id => id.replace(/"/g, '')));
                    return respond(days.filter(day => day.hasFacts && ids.has(day.id)).map(day => ({ day_id: day.id })));
                }
                if (path === 'rpc/replace_gsc_history_day') {
                    const day = days.find(item => item.data_date === body.p_date)!;
                    day.hasFacts = Array.isArray(body.p_facts) && body.p_facts.length > 0;
                    day.imported_at = new Date().toISOString();
                    day.is_incomplete = body.p_is_incomplete;
                    return respond(true);
                }
                if (path === 'gsc_sync_jobs') {
                    job.status = body.status;
                    if ('cursor_date' in body) job.cursor = body.cursor_date;
                    return new Response(null, { status: 204 });
                }
                if (path === 'clients') return respond([]);
                if (path === 'client_integrations') return new Response(null, { status: 204 });
                throw new Error(`Unexpected mock request: ${url.pathname}`);
            },
        },
    });
    const deps = {
        createAdminClient: () => admin,
        getGoogleAccessToken: async () => ({ token: 'fake-token', creds: { site_url: 'sc-domain:example.test' } }),
        fetchGscDay: async (property: string, _token: string, date: string) => {
            fetched.push(date);
            // Google now returns data for the older days too.
            const facts = options.recentHaveFacts && date <= finalThrough
                ? [{ grain: 'property', page: '', query: '', clicks: 1, impressions: 2, position: 3, device: null, country: null, surface: 'organic' }]
                : [];
            return {
                date, property, fetchedAt: new Date().toISOString(), facts, pageLimited: false, queryLimited: false,
                isIncomplete: date > finalThrough, organicTotalsScope: null, organicTotalsLabel: null,
            };
        },
        refreshClientLiveUrls: async () => ({ refreshed: 0 }),
        createGscAiRangeFetcher: () => { throw new Error('AI Search is not part of this test'); },
    };
    return { dates, days, job, fetched, deps: deps as never };
}

test('worker: once recent days have facts, pending claims re-pull every stored empty final day', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T18:00:00Z') });
    const h = harness({ recentHaveFacts: true });
    await runGscSyncWorker({ budgetMs: 240000, skipAi: true }, h.deps);
    const finalThrough = finalHistoryDate(new Date());
    const stillEmpty = h.days.filter(day => !day.hasFacts && !day.is_incomplete && day.data_date <= finalThrough);
    assert.deepEqual(stillEmpty, []);
    assert.equal(h.job.cursor, EMPTY_REPULL_DONE);
    assert.ok(h.job.claims > 1, 'the pass spills across claims');
    assert.ok(h.fetched.includes(h.dates[200]), 'days older than 90 are re-pulled');
});

test('worker: while every stored day is empty, no older empty day is re-pulled', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T18:00:00Z') });
    const h = harness({ recentHaveFacts: false });
    await runGscSyncWorker({ budgetMs: 240000, skipAi: true }, h.deps);
    const older = h.fetched.filter(date => h.dates.indexOf(date) >= 7);
    assert.deepEqual(older, []);
    assert.equal(h.job.cursor, null);
});
