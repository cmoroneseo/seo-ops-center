import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { runGscSyncWorker } from '@/lib/supabase/gsc-background';
import { createGscAiRangeFetcher } from './ai-scope';

for (const aiEnabled of [false, true]) {
    test(aiEnabled ? 'AI quota failure leaves web healthy and the next web claim runs' : 'daily worker makes no AI calls with the flag off', async t => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-09T14:00:00Z') });
        const previousAi = process.env.GSC_AI_SEARCH_ENABLED;
        const previousHistory = process.env.GSC_HISTORY_ENABLED;
        process.env.GSC_HISTORY_ENABLED = 'true';
        process.env.GSC_AI_SEARCH_ENABLED = String(aiEnabled);
        t.after(() => {
            if (previousAi === undefined) delete process.env.GSC_AI_SEARCH_ENABLED;
            else process.env.GSC_AI_SEARCH_ENABLED = previousAi;
            if (previousHistory === undefined) delete process.env.GSC_HISTORY_ENABLED;
            else process.env.GSC_HISTORY_ENABLED = previousHistory;
        });
        const warnings = t.mock.method(console, 'warn', () => {});
        const jobs = [1, 2].map(id => ({
            id: String(id), organization_id: 'org', client_id: `client-${id}`,
            property: `sc-domain:client-${id}.test`, attempts: 1, lease_token: `lease-${id}`,
        }));
        const events: string[] = [];
        const admin = createClient('https://db.example.test', 'fake-key', {
            global: {
                fetch: async (input, init) => {
                    const url = new URL(String(input));
                    switch (url.pathname.replace('/rest/v1/', '')) {
                        case 'rpc/claim_gsc_sync': {
                            const job = jobs.shift();
                            return Response.json(job ? [job] : []);
                        }
                        case 'gsc_history_days':
                        case 'clients':
                            return Response.json([]);
                        case 'rpc/replace_gsc_history_day': {
                            const body = JSON.parse(String(init?.body));
                            events.push(`web:${body.p_client_id}`);
                            return Response.json(true);
                        }
                        case 'gsc_sync_jobs':
                            assert.equal(JSON.parse(String(init?.body)).attempts, 0);
                            events.push(`finish:${url.searchParams.get('id')}`);
                            return new Response(null, { status: 204 });
                        case 'client_integrations':
                            return new Response(null, { status: 204 });
                        default:
                            throw new Error(`Unexpected mock request: ${url.pathname}`);
                    }
                },
            },
        });
        const result = await runGscSyncWorker({}, {
            createAdminClient: () => admin,
            getGoogleAccessToken: async id => ({ token: 'fake-token', creds: { site_url: `sc-domain:${id}.test` } }),
            fetchGscDay: async (property, _token, date) => ({
                date, property, fetchedAt: new Date().toISOString(), facts: [], pageLimited: false, queryLimited: false,
                isIncomplete: false, organicTotalsScope: null, organicTotalsLabel: null,
            }),
            refreshClientLiveUrls: async () => ({ refreshed: 0 }),
            createGscAiRangeFetcher: (property, token, options) => createGscAiRangeFetcher(property, token, {
                ...options, fetch: async () => {
                    events.push('ai');
                    return new Response(null, { status: 429 });
                },
            }),
        });

        assert.deepEqual(result, { imported: 8, failed: 0 });
        assert.deepEqual(events, [
            ...Array(4).fill('web:client-1'), 'finish:eq.1', ...(aiEnabled ? ['ai'] : []),
            ...Array(4).fill('web:client-2'), 'finish:eq.2',
        ]);
        assert.equal(warnings.mock.callCount(), aiEnabled ? 1 : 0);
    });
}
