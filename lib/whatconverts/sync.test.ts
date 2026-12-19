import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { InvalidProfileError } from './client';
import { createWhatConvertsStore, MigrationMissingError, type Profile, type WhatConvertsStore } from './store';
import { syncMappedClients, syncProfile } from './sync';

const profile: Profile = {
    organizationId: 'org', clientId: 'client', accountId: 5, profileId: 9, hostAliases: [],
    syncStatus: 'never_synced', lastError: null, lastSyncedAt: null, syncedRanges: [], updatedAt: '2026-01-01T00:00:00Z',
};
const raw = { lead_id: 1, account_id: 5, profile_id: 9, lead_type: 'Web Form', date_created: '2026-06-05T00:00:00Z' };

function fakeStore() {
    const writes: unknown[] = [];
    const statuses: unknown[] = [];
    const store: WhatConvertsStore = {
        get: async () => profile,
        listActive: async () => [profile, { ...profile, profileId: 10 }, { ...profile, profileId: 11 }],
        async domain() { return 'example.com'; },
        async checkLeadStorage() {},
        async upsert(rows) { writes.push(rows); },
        async exclude(_profile, ids) { writes.push(ids); },
        async finish(_profile, result) { statuses.push(result); },
        async remove() { assert.fail(); },
        async save() { return assert.fail(); },
    };
    return { store, writes, statuses };
}

test('30-day rolling pull deduplicates, writes allowlisted batches and removes reclassified IDs before marking OK', async () => {
    const { store, writes, statuses } = fakeStore();
    const now = () => Date.parse('2026-07-01T00:00:00Z');
    const api = { async *leadPages(query: unknown) {
        assert.deepEqual(query, { profileId: 9, accountId: 5, startDateIso: '2026-06-01T00:00:00Z', endDateIso: '2026-07-01T00:00:00Z' });
        yield [...Array.from({ length: 502 }, (_, i) => ({ ...raw, lead_id: i + 1 })),
            { ...raw, lead_id: 1, spam: true }, { ...raw, lead_id: 2, message: 'private' }];
    } };
    assert.deepEqual(await syncProfile({ store, api, now }, profile), { status: 'ok', upserted: 501 });
    assert.deepEqual(writes.map(batch => (batch as unknown[]).length), [500, 1, 1]);
    assert.deepEqual(writes[2], [1]);
    assert.doesNotMatch(JSON.stringify(writes), /private/);
    assert.deepEqual(statuses, [{ status: 'ok', at: '2026-07-01T00:00:00.000Z',
        ranges: [{ startDateIso: '2026-06-01T00:00:00Z', endDateIso: '2026-07-01T00:00:00Z' }] }]);
});

test('HTTP 410, transport errors and mismatched tenant data never write leads or publish zero', async () => {
    for (const error of [new InvalidProfileError(), new Error('private'), null]) {
        const { store, writes, statuses } = fakeStore();
        const api = { async *leadPages() {
            yield [raw];
            if (error) throw error;
            yield [{ ...raw, profile_id: 99 }];
        } };
        const result = await syncProfile({ store, api }, profile);
        assert.equal(result.status, error instanceof InvalidProfileError ? 'invalid_profile_410' : 'error');
        assert.ok(!('upserted' in result));
        assert.deepEqual(writes, []);
        assert.equal(statuses.length, 1);
        assert.doesNotMatch(JSON.stringify([statuses, result]), /private|ranges|upserted/);
    }
});

test('runner isolates errors including failed status writes, and stops at its deadline', async () => {
    const { store, statuses } = fakeStore();
    const finish = store.finish;
    store.finish = async (p, result) => {
        if (p.profileId === 9) throw new Error('private');
        await finish(p, result);
    };
    const api = { async *leadPages({ profileId }: { profileId: number }) {
        if (profileId === 10) throw new InvalidProfileError();
        yield [];
    } };
    assert.deepEqual(await syncMappedClients({ store, api }, 'org'), { ok: 1, error: 1, invalid_profile_410: 1, deferred: 0 });
    assert.equal(statuses.length, 2);
    assert.deepEqual(await syncMappedClients({ store, api, signal: AbortSignal.abort() }, 'org'),
        { ok: 0, error: 0, invalid_profile_410: 0, deferred: 3 });
});

test('storage scopes reads, deletes and status writes, upserts on lead_id, preserves last success on failure', async () => {
    const calls: { table: string; filters: Record<string, unknown>; patch?: unknown; conflict?: string }[] = [];
    const db = { from(table: string) {
        const call: typeof calls[number] = { table, filters: {} };
        calls.push(call);
        return {
            select() { return this; }, delete() { return this; },
            eq(key: string, value: unknown) { call.filters[key] = value; return this; },
            in(key: string, value: unknown) { call.filters[key] = value; return this; },
            update(patch: unknown) { call.patch = patch; return this; },
            upsert(_rows: unknown, options: { onConflict: string }) { call.conflict = options.onConflict; return { error: null }; },
            async maybeSingle() { return { data: {}, error: null }; },
        };
    } };
    const store = createWhatConvertsStore(db as unknown as SupabaseClient);
    await store.get(profile);
    await store.remove(profile);
    await store.exclude(profile, [1]);
    await store.finish(profile, { status: 'invalid_profile_410', message: 'Unreadable' });
    await store.finish(profile, { status: 'ok', at: profile.updatedAt, ranges: [] });
    await store.upsert([]);
    for (const call of calls.slice(0, 5)) {
        assert.equal(call.filters.organization_id, 'org');
        assert.equal(call.filters.client_id, 'client');
    }
    assert.deepEqual(calls[2].filters.lead_id, [1]);
    assert.equal(calls[3].filters.updated_at, profile.updatedAt);
    assert.deepEqual(calls[3].patch, { sync_status: 'invalid_profile_410', last_error: 'Unreadable', updated_at: (calls[3].patch as Record<string, unknown>).updated_at });
    assert.equal((calls[4].patch as Record<string, unknown>).last_synced_at, profile.updatedAt);
    assert.equal(calls[5].table, 'whatconverts_leads');
    assert.equal(calls[5].conflict, 'lead_id');
});

test('both missing relation codes map to a safe migration error', async () => {
    for (const code of ['42P01', 'PGRST205']) {
        const db = { from() { return {
            select() { return this; }, eq() { return this; },
            maybeSingle() { return { error: { code, message: 'private' } }; },
        }; } };
        await assert.rejects(createWhatConvertsStore(db as unknown as SupabaseClient).get(profile), MigrationMissingError);
    }
});

test('empty pulls do not mark coverage when the leads table is missing', async () => {
    const { store, statuses } = fakeStore();
    store.checkLeadStorage = async () => { throw new MigrationMissingError(); };
    const api = { async *leadPages() { yield []; } };
    await assert.rejects(syncProfile({ store, api }, profile), MigrationMissingError);
    assert.deepEqual(statuses, [{ status: 'error', message: 'WhatConverts storage requires migration 190.' }]);
});

test('a mapping edited during the pull cannot receive stale lead or status writes', async () => {
    const { store, writes, statuses } = fakeStore();
    store.get = async () => ({ ...profile, updatedAt: '2026-06-01T00:00:00Z' });
    const api = { async *leadPages() { yield [raw]; } };
    await assert.rejects(syncProfile({ store, api }, profile));
    assert.deepEqual(writes, []);
    assert.deepEqual(statuses, []);
});
