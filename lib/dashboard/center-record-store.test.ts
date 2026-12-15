import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { appendRecord, subjectExists } from './center-record-store';

function fixture(fetch: typeof globalThis.fetch) {
    return createClient('https://fixture.invalid', 'fixture', {
        global: { fetch },
        auth: { persistSession: false, autoRefreshToken: false },
    });
}

test('subjects must still exist in the selected organization', async () => {
    for (const kind of ['audit', 'event', 'checkin', 'assignee'] as const) {
        const member = kind === 'checkin' || kind === 'assignee';
        let present = true;
        const db = fixture(async (url) => {
            const { pathname, searchParams } = new URL(String(url));
            assert.equal(pathname, '/rest/v1/' + (member ? 'organization_members' : 'clients'));
            assert.equal(searchParams.get(member ? 'user_id' : 'id'), 'eq.subject');
            const visible = present && searchParams.get('organization_id') === 'eq.org';
            return Response.json(visible ? [{ id: 'row' }] : []);
        });
        assert.equal(await subjectExists(db, 'org', kind, 'subject'), true);
        assert.equal(await subjectExists(db, 'other', kind, 'subject'), false);
        present = false;
        assert.equal(await subjectExists(db, 'org', kind, 'subject'), false);
    }
});

test('only the latest revision of the exact record may be advanced', async () => {
    const owner = { organizationId: 'org', userId: 'owner' };
    const body = { decision: 'Resolved' as const, reason: 'Checked' };
    const scope = { organization_id: 'org', owner_id: 'owner', kind: 'audit', subject_id: 'client', record_key: 'onboarding' };
    let latest = 0;
    let attempts = 0;
    let race = false;
    let unavailable = false;
    const db = fixture(async (url, init) => {
        if (init?.method === 'POST') {
            attempts++;
            assert.deepEqual(JSON.parse(String(init.body)), { ...scope, body, revision: latest + 1 });
            if (race) return Response.json({ code: '23505' }, { status: 409 });
            latest++;
            return new Response(null, { status: 201 });
        }
        const params = new URL(String(url)).searchParams;
        for (const [key, value] of Object.entries(scope)) assert.equal(params.get(key), 'eq.' + value);
        assert.equal(params.get('order'), 'revision.desc');
        assert.equal(params.get('limit'), '1');
        if (unavailable) return Response.json({}, { status: 503 });
        return Response.json(latest ? [{ revision: latest }] : []);
    });
    const save = (revision: number) => appendRecord(db, owner, {
        kind: 'audit', subject: 'client', key: 'onboarding', revision, body,
    });
    assert.equal(await save(1), 409);
    assert.equal(await save(0), 201);
    assert.equal(await save(1), 201);
    assert.equal(await save(0), 409);
    assert.equal(await save(8), 409);
    assert.equal(attempts, 2);
    race = true;
    assert.equal(await save(2), 409);
    unavailable = true;
    assert.equal(await save(2), 503);
    assert.equal(attempts, 3);
});
