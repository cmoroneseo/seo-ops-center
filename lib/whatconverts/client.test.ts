import assert from 'node:assert/strict';
import test from 'node:test';
import { createWhatConvertsClient, InvalidProfileError, NotConfiguredError, WhatConvertsApiError } from './client';

const env = { WHATCONVERTS_API_TOKEN: 'fixture', WHATCONVERTS_API_SECRET: 'placeholder' } as NodeJS.ProcessEnv;
const query = { profileId: 7, accountId: 3, startDateIso: '2025-01-01T00:00:00Z', endDateIso: '2026-01-01T00:00:00Z' };

function mock(responses: Response[]) {
    const urls: URL[] = [];
    const waits: number[] = [];
    const api = createWhatConvertsClient({
        env, sleep: async ms => { waits.push(ms); },
        fetchImpl: async (url, init) => {
            const parsed = new URL(String(url));
            assert.equal(parsed.origin, 'https://app.whatconverts.com');
            assert.match(parsed.pathname, /^\/api\/v1\//);
            assert.equal(init?.cache, 'no-store');
            assert.equal(init?.redirect, 'manual');
            assert.ok(new Headers(init?.headers).get('authorization') === 'Basic ' + Buffer.from('fixture:placeholder').toString('base64'));
            urls.push(parsed);
            return responses.shift()!;
        },
    });
    return { api, urls, waits };
}

test('missing or blank configuration fails before fetch', async () => {
    let count = 0;
    const api = createWhatConvertsClient({ env: {} as NodeJS.ProcessEnv, fetchImpl: async () => { count++; return Response.json({}); } });
    await assert.rejects(api.listAccounts(), NotConfiguredError);
    assert.equal(count, 0);
});

test('accounts and profiles paginate sequentially with a pause even between endpoints', async () => {
    const { api, urls, waits } = mock([
        Response.json({ total_pages: 2, accounts: [{ account_id: 3 }] }),
        Response.json({ total_pages: 2, accounts: [{ account_id: 4 }] }),
        Response.json({ total_pages: 1, profiles: [{ profile_id: 7 }] }),
    ]);
    assert.equal((await api.listAccounts()).length, 2);
    assert.equal((await api.listProfiles(3))[0].profile_id, 7);
    assert.equal(urls[2].pathname, '/api/v1/accounts/3/profiles');
    assert.deepEqual(urls.map(url => url.searchParams.get('page_number')), ['1', '2', '1']);
    assert.deepEqual(waits, [350, 350]);
});

test('400 days fits one request window, every page has explicit UTC bounds, cap and asc order', async () => {
    const { api, urls, waits } = mock([1, 2].map(n => Response.json({ total_pages: 2, page_number: n, leads: [{ lead_id: n }] })));
    const endDateIso = '2026-02-05T00:00:00Z';
    const leads = await api.fetchAllLeads({ ...query, endDateIso, leadsPerPage: 3000 });
    assert.deepEqual(leads.map(l => l.lead_id), [1, 2]);
    assert.deepEqual(waits, [350]);
    assert.equal(urls.length, 2);
    for (const [i, url] of urls.entries()) {
        assert.deepEqual(Object.fromEntries(url.searchParams), {
            profile_id: '7', account_id: '3', leads_per_page: '2500', order: 'asc',
            start_date: query.startDateIso, end_date: endDateIso, page_number: String(i + 1),
        });
    }
});

test('401 days splits at 365, retains both endpoints, handles missing leads on empty pages', async () => {
    const { api, urls, waits } = mock([
        Response.json({ total_pages: 0, total_leads: 0 }), Response.json({ total_pages: 1, total_leads: 0, leads: [] }),
    ]);
    const endDateIso = '2026-02-06T00:00:00Z';
    assert.deepEqual(await api.fetchAllLeads({ ...query, endDateIso }), []);
    assert.deepEqual(urls.map(u => [u.searchParams.get('start_date'), u.searchParams.get('end_date')]), [
        [query.startDateIso, query.endDateIso], [query.endDateIso, endDateIso],
    ]);
    assert.deepEqual(waits, [350]);
    await assert.rejects(api.listLeads({ ...query, startDateIso: '2025-01-01' }), RangeError);
    await assert.rejects(api.listLeads({ ...query, endDateIso }), RangeError);
    await assert.rejects(api.listLeads({ ...query, profileId: 0 }), RangeError);
    assert.equal(urls.length, 2);
});

test('410 has a dedicated type and errors never include HTTP bodies, headers or transport details', async () => {
    for (const status of [410, 400, 500, 302]) {
        const { api } = mock([new Response('do-not-echo', { status })]);
        await assert.rejects(api.fetchAllLeads(query), error => {
            assert.ok(error instanceof WhatConvertsApiError);
            assert.equal(error.status, status);
            assert.equal(error instanceof InvalidProfileError, status === 410);
            assert.doesNotMatch(String(error), /do-not-echo|fixture|placeholder/);
            return true;
        });
    }
    const api = createWhatConvertsClient({ env, fetchImpl: async () => { throw new Error('do-not-echo'); } });
    await assert.rejects(api.fetchAllLeads(query), { message: 'WhatConverts request failed (HTTP 0).' });
});

test('malformed pages cannot certify zero leads', async () => {
    for (const response of [Response.json({}), new Response('do-not-echo'), Response.json({ total_pages: 1, total_leads: 10 })]) {
        const { api } = mock([response]);
        await assert.rejects(api.fetchAllLeads(query), WhatConvertsApiError);
    }
});
