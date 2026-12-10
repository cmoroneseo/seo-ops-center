import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { middleware } from '../../middleware.ts';
import { guidedSetupEnabledForClient } from '../guided-setup/flags.ts';
import type { ExistingTrackedKeyword, KeywordSource } from '../keyword-tracking/plan.ts';
import type { KeywordTrackingStore } from '../keyword-tracking/store.ts';
import { keywordsChosen } from '../onboarding/setup-checklist.ts';
import { normalizeTrackerQuery } from '../search-reporting/tracker.ts';
import { profileFromStored } from '../topical-map/profile.ts';
import { createClientKeywordHandlers } from './handlers.ts';
import { dedupeClientKeywords, planSeedChanges, resolveSeedKeywords, type ClientKeyword } from './keywords.ts';
import { createClientKeywordStore, type ClientKeywordStore } from './store.ts';

const clientId = 'abcdef01-2345-4678-9abc-def012345678';
const otherId = 'abcdef01-2345-4678-9abc-def012345679';
const organizationId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const context = { params: Promise.resolve({ id: clientId }) };
const url = `https://app.example/api/clients/${clientId}/keywords`;
const env = { GUIDED_SETUP_ENABLED: 'true', GUIDED_SETUP_CLIENT_IDS: clientId };

function keyword(text: string, active = true, index = 0): ClientKeyword {
    return {
        id: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`,
        keyword: text, normalizedKey: normalizeTrackerQuery(text), active, tags: [],
        intent: null, service: null, location: null, priority: null, source: 'manual',
    };
}

function request(method: string, data?: unknown, suffix = '') {
    return new Request(url + suffix, { method, body: data === undefined ? undefined : JSON.stringify(data) });
}

function fixture(initial: ClientKeyword[] = []) {
    let rows = initial.slice();
    const existing: ExistingTrackedKeyword[] = [];
    const sources: KeywordSource[] = [];
    const notes: string[] = [];
    let liveGsc = false;
    const keywords: ClientKeywordStore = {
        async list(scope, ids) {
            assert.equal(scope.organizationId, organizationId);
            assert.equal(scope.clientId, clientId);
            return rows.filter(row => row.active && (!ids || ids.includes(row.id)));
        },
        async add(scope, fields, actor) {
            assert.equal(scope.clientId, clientId);
            assert.equal(actor, userId);
            const result = { ...keyword(fields.keyword, true, rows.length), ...fields };
            rows.push(result);
            return result;
        },
        async update(_scope, id, fields) {
            const row = rows.find(row => row.id === id);
            return row ? Object.assign(row, fields) : null;
        },
        async saveSeeds(_scope, previous, selected) {
            const plan = planSeedChanges(previous, selected);
            rows = rows.filter(row => !plan.deactivate.includes(row.normalizedKey));
            rows.push(...plan.add.map((text, index) => keyword(text, true, rows.length + index)));
            return rows;
        },
    };
    const tracking: KeywordTrackingStore = {
        async listKeywords() { return existing; },
        async findLiveGscTarget() { return liveGsc ? 'gsc' : null; },
        async insertGscTarget() { liveGsc = true; return 'gsc'; },
        async insertKeywords(_scope, target, keywords, source) {
            assert.equal(target, 'gsc');
            sources.push(source);
            for (const { normalizedKey } of keywords) {
                assert.ok(!existing.some(row => row.normalizedKey === normalizedKey));
                existing.push({ id: normalizedKey, normalizedKey, active: true });
            }
        },
        async reactivateKeywords(_scope, ids, source) {
            sources.push(source);
            for (const row of existing) if (ids.includes(row.id)) row.active = true;
        },
        async insertNote(_scope, _target, body) { notes.push(body); },
    };
    return {
        existing, sources, notes, tracking,
        handlers: createClientKeywordHandlers({
            enabledForClient: id => guidedSetupEnabledForClient(id, env),
            authorize: async () => ({ ok: true, organizationId, clientId, userId }),
            stores: async () => ({ keywords, tracking }),
        }),
    };
}

test('shared keywords dedupe and topical-map edits preserve keywords outside the wizard selection', () => {
    assert.deepEqual(dedupeClientKeywords([' Roof \n Repair ', 'roof repair', ' ', 'New York']), ['Roof Repair', 'New York']);
    assert.deepEqual(planSeedChanges(['Roof Repair', 'Floor Repair'], [' ROOF repair ', ' Drain Cleaning ']), {
        add: ['Drain Cleaning'],
        deactivate: ['floor repair'],
    });
});

test('allowlisted seeds and the checklist use only active shared keywords, capped at 40', async () => {
    const profile = profileFromStored({ keywords: ['legacy keyword'] });
    const rows = [keyword('inactive', false), keyword('a'.repeat(81)), ...Array.from({ length: 45 }, (_, i) => keyword(`shared ${i}`))];
    const shared = await resolveSeedKeywords(profile?.keywords, async () => rows);
    assert.deepEqual(shared, Array.from({ length: 40 }, (_, i) => `shared ${i}`));
    assert.equal(keywordsChosen(shared), true);
    assert.equal(keywordsChosen(await resolveSeedKeywords(profile?.keywords, async () => [])), false);
    assert.deepEqual(await resolveSeedKeywords(profile?.keywords), ['legacy keyword']);

    const generate = readFileSync(new URL('../../app/api/topical-map/generate/route.ts', import.meta.url), 'utf8');
    assert.match(generate, /guidedSetupEnabledForClient\(clientCheck.id\)[\s\S]*?resolveSeedKeywords\(body\?\.keywords, loadSharedKeywords\)/);
    const checklist = readFileSync(new URL('../../components/onboarding/SetupChecklist.tsx', import.meta.url), 'utf8');
    assert.match(checklist, /sharedKeywords \? resolveSeedKeywords\(undefined, \(\) => listClientKeywords\(clientId\)\)/);
    assert.match(checklist, /keywords: sharedKeywords \? keywords : profileResult.failed \? null : profileResult.profile\?\.keywords/);
});

test('keyword routes and middleware return empty 404s when disabled or not allowlisted', async t => {
    const originalFlag = process.env.GUIDED_SETUP_ENABLED;
    const originalIds = process.env.GUIDED_SETUP_CLIENT_IDS;
    t.after(() => {
        if (originalFlag === undefined) delete process.env.GUIDED_SETUP_ENABLED;
        else process.env.GUIDED_SETUP_ENABLED = originalFlag;
        if (originalIds === undefined) delete process.env.GUIDED_SETUP_CLIENT_IDS;
        else process.env.GUIDED_SETUP_CLIENT_IDS = originalIds;
    });
    for (const settings of [
        { GUIDED_SETUP_ENABLED: 'false', GUIDED_SETUP_CLIENT_IDS: clientId },
        { GUIDED_SETUP_ENABLED: 'true', GUIDED_SETUP_CLIENT_IDS: otherId },
    ]) {
        Object.assign(process.env, settings);
        const handlers = createClientKeywordHandlers({
            enabledForClient: id => guidedSetupEnabledForClient(id, settings),
            authorize: () => assert.fail('Authorized outside the allowlist'),
            stores: () => assert.fail('Loaded stores outside the allowlist'),
        });
        for (const [handler, req] of [
            [handlers.GET, request('GET')],
            [handlers.POST, request('POST', {})],
            [handlers.PATCH, request('PATCH', {})],
            [handlers.PROMOTE, request('POST', {}, '/promote')],
            [handlers.EXPORT, request('GET', undefined, '/export?format=semrush')],
        ] as const) {
            for (const res of [await handler(req, context), await middleware(new NextRequest(req.url, { method: req.method }))]) {
                assert.equal(res.status, 404);
                assert.equal(await res.text(), '');
            }
        }
    }
});

test('allowlisted access still requires tenant membership', async () => {
    const handlers = createClientKeywordHandlers({
        enabledForClient: () => true,
        authorize: async () => ({ ok: false, status: 403, error: 'Forbidden' }),
        stores: () => assert.fail('Loaded stores for an unauthorized user'),
    });
    assert.equal((await handlers.GET(request('GET'), context)).status, 403);
});

test('POST validates structured fields and PATCH changes or deactivates a keyword', async () => {
    const { handlers } = fixture();
    for (const invalid of [{ keyword: '  ' }, { keyword: 'roof', priority: 6 }, { keyword: 'roof', source: 'research' }, { keyword: 'roof', clientId: otherId }]) {
        assert.equal((await handlers.POST(request('POST', invalid), context)).status, 400);
    }
    const added = await handlers.POST(request('POST', {
        keyword: ' Roof   repair ', intent: 'local', service: ' Roofing ', location: ' Austin ', priority: 1, source: 'gsc',
    }), context);
    assert.equal(added.status, 200);
    const { keyword: row } = await added.json();
    assert.deepEqual(row, {
        ...keyword('Roof repair'), intent: 'local', service: 'Roofing', location: 'Austin', priority: 1, source: 'gsc',
    });

    const edited = await handlers.PATCH(request('PATCH', { id: row.id, priority: null }), context);
    assert.equal((await edited.json()).keyword.priority, null);
    const deactivated = await handlers.PATCH(request('PATCH', { id: row.id, active: false }), context);
    assert.equal((await deactivated.json()).keyword.active, false);
    assert.deepEqual(await (await handlers.GET(request('GET'), context)).json(), { keywords: [] });
});

test('re-adding a normalized keyword reactivates its row and preserves stored details', async () => {
    const raw = String.raw`Roof, "Repair" \ Austin`;
    const existing = { ...keyword(raw), intent: 'local' as const, service: 'Roofing' };
    const { normalizedKey, ...fields } = existing;
    const methods: string[] = [];
    const supabase = createClient('https://supabase.example.test', 'test-key', {
        auth: { persistSession: false },
        global: {
            fetch: async (input, init) => {
                const query = new URL(String(input)).searchParams;
                methods.push(init?.method ?? '');
                if (init?.method === 'POST') {
                    assert.equal(query.get('on_conflict'), 'client_id,normalized_key');
                    assert.match(new Headers(init.headers).get('prefer') ?? '', /resolution=ignore-duplicates/);
                    return Response.json([]);
                }
                assert.equal(init?.method, 'PATCH');
                assert.equal(query.get('client_id'), `eq.${clientId}`);
                assert.equal(query.get('organization_id'), `eq.${organizationId}`);
                assert.equal(query.get('active'), 'eq.false');
                assert.equal(query.get('normalized_key'), String.raw`in.("roof, \"repair\" \\ austin")`);
                assert.deepEqual(JSON.parse(String(init?.body)), { active: true });
                return Response.json([{ ...fields, normalized_key: normalizedKey }]);
            },
        },
    });
    const store = createClientKeywordStore(supabase);
    assert.deepEqual(await store.add({ clientId, organizationId }, {
        keyword: raw.toLowerCase(), intent: null, service: null, location: null, priority: null, source: 'manual',
    }, userId), existing);
    assert.deepEqual(methods, ['POST', 'PATCH']);
});

test('promotion adds with research provenance, preserves the 50-keyword cap and can be retried', async () => {
    const rows = [keyword('already', true, 1), keyword('reactivate', true, 2), keyword('new', true, 3), keyword('overflow', true, 4)];
    const { handlers, existing, sources, notes } = fixture(rows);
    existing.push(...Array.from({ length: 47 }, (_, i) => ({ id: String(i), normalizedKey: `other ${i}`, active: true })));
    existing.push({ id: 'already', normalizedKey: 'already', active: true });
    existing.push({ id: 'reactivate', normalizedKey: 'reactivate', active: false });

    const promote = async () => {
        const res = await handlers.PROMOTE(request('POST', { ids: [...rows.map(row => row.id), rows[0].id] }, '/promote'), context);
        assert.equal(res.status, 200);
        return res.json();
    };
    const first = await promote();
    assert.equal(first.plan.cap, 50);
    assert.deepEqual(first.plan.insert.map((row: ClientKeyword) => row.keyword), ['new']);
    assert.deepEqual(first.plan.reactivate.map((row: ClientKeyword) => row.keyword), ['reactivate']);
    assert.deepEqual(first.plan.rejectedByCap.map((row: ClientKeyword) => row.keyword), ['overflow']);
    assert.deepEqual(sources, ['research', 'research']);
    assert.equal(existing.filter(row => row.active).length, 50);

    assert.equal((await promote()).wrote, false);
    assert.equal(existing.filter(row => row.active).length, 50);
    assert.equal(notes.length, 1);
});

test('Semrush CSV escapes quotes, commas and newlines and performs no external fetch', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('CSV export must not fetch a provider'));
    const { handlers } = fixture([keyword('roof, \"shingles\"\nlocal'), keyword('inactive', false, 1)]);
    const res = await handlers.EXPORT(request('GET', undefined, '/export?format=semrush'), context);
    assert.equal(res.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="semrush-keywords.csv"');
    assert.equal(await res.text(), 'keyword\r\n"roof, ""shingles""\nlocal"\r\n');
    assert.equal(fetch.mock.callCount(), 0);
});
