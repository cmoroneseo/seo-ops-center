import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = readFileSync(new URL('../../migrations/165_client_station_line.sql', import.meta.url), 'utf8');
const org = '11111111-1111-1111-1111-111111111111';
const otherOrg = '22222222-2222-2222-2222-222222222222';
const pilot = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const otherClient = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const nearbyName = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

async function database(db: PGlite) {
    await db.exec(`
        create role anon;
        create role authenticated;
        create role service_role bypassrls;
        create table public.organizations (id uuid primary key);
        create table public.clients (
            id uuid primary key, organization_id uuid not null references public.organizations(id), name text not null
        );
        create function public.get_user_org_ids() returns setof uuid language sql stable as $$
            select nullif(current_setting('test.org', true), '')::uuid
        $$;
        grant select on public.clients to authenticated;
        insert into organizations values ('${org}'), ('${otherOrg}');
        insert into clients values ('${pilot}', '${org}', 'Floor Co Design USA'),
            ('${otherClient}', '${otherOrg}', 'Other Client'), ('${nearbyName}', '${org}', 'Floor Co Design USA East');
    `);
    await db.exec(migration);
}

test('station migration seeds the pilot, enforces RPC rules atomically, and isolates tenant history', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await database(db);

    const move = (to: string | null, { ownerOrg = org, client = pilot, actor = 'SEO Manager', note = null as string | null,
        warnings = [], expected = '' as string | null } = {}) =>
        db.query<{ result: { state: Record<string, unknown>; transition: Record<string, unknown> } }>(
            'select public.move_client_station($1, $2, $3, $4, $5, $6, $7) as result',
            [ownerOrg, client, to, actor, note, JSON.stringify(warnings), expected],
        );
    const patch = (details: Record<string, unknown>, ownerOrg = org, client = pilot) => db.query(
        'select public.update_client_station_details($1, $2, $3)', [ownerOrg, client, JSON.stringify(details)],
    );
    const readState = () => db.query(
        'select client_id, station, owner, due_date::text, entered_at, blocker_type, blocker_text from public.client_station_state order by client_id',
    );
    const readLog = () => db.query(
        'select client_id, from_station, to_station, note, gate_warnings from public.client_station_transitions order by created_at, id',
    );

    assert.deepEqual((await readState()).rows, [{
        client_id: pilot, station: null, owner: null, due_date: null, entered_at: null, blocker_type: null, blocker_text: null,
    }]);
    const seed = migration.slice(migration.indexOf('-- The pilot starts TBD.'), migration.indexOf('\ncommit;'));
    await db.exec(seed);
    assert.equal((await readState()).rows.length, 1);

    await db.exec('set role service_role');
    await assert.rejects(db.query('delete from public.client_station_state'), /permission denied/);
    await assert.rejects(move('research', { ownerOrg: otherOrg }), /client_scope_mismatch/);
    await assert.rejects(patch({ owner: 'Wrong org' }, otherOrg), /client_scope_mismatch/);
    await assert.rejects(move(null), /unknown_station/);
    await assert.rejects(move('unknown'), /unknown_station/);
    await assert.rejects(move('research', { client: nearbyName, actor: '' }), /check constraint/);
    assert.equal((await readState()).rows.length, 1, 'failed initial move does not leave a state row');

    const first = (await move('onboarding', { expected: null })).rows[0].result;
    assert.equal(first.transition.from_station, null);
    assert.equal(first.state.entered_at, first.transition.created_at);
    await assert.rejects(move('onboarding'), /same_station/);
    await assert.rejects(move('measure'), /forward_skip_requires_note/);
    await assert.rejects(move('measure', { note: '\t\n \u00a0\uFEFF' }), /forward_skip_requires_note/);
    await assert.rejects(move('research', { expected: null }), /station_changed/);
    await assert.rejects(move('research', { actor: '' }), /check constraint/);
    assert.equal((await readState()).rows[0].station, 'onboarding', 'history failure rolls back the station update');
    assert.equal((await readLog()).rows.length, 1, 'rejected transitions do not create history');

    const warnings = [{ gate: 'access_tracking_gate', status: 'failed', detail: 'Tracking pending' }];
    await patch({ owner: 'SEO Manager', due_date: '2026-12-15', blocker_type: 'tracking', blocker_text: 'Tracking pending' });
    await assert.rejects(patch({ blocker_type: null }), /invalid_blocker/);
    await assert.rejects(patch({ blocker_type: 'access', blocker_text: '\t\u00a0' }), /client_station_state_blocker_pair/);
    assert.equal((await readLog()).rows.length, 1, 'metadata updates do not create transition rows');
    const warningMove = (await move('research', { warnings })).rows[0].result;
    assert.deepEqual(warningMove.transition.gate_warnings, warnings);
    assert.equal(warningMove.state.owner, 'SEO Manager');
    assert.equal(warningMove.state.due_date, '2026-12-15');
    assert.equal(warningMove.state.blocker_type, 'tracking');

    await move('review_renew', { note: ' Contract cycle already completed ' });
    await move('intake_build_sheet');
    await patch({ owner: null, due_date: null, blocker_type: null, blocker_text: null });
    const cleared = (await readState()).rows[0];
    assert.equal(cleared.owner, null);
    assert.equal(cleared.due_date, null);
    assert.equal(cleared.blocker_type, null);
    assert.equal(cleared.blocker_text, null);
    assert.ok(cleared.entered_at);
    await patch({ owner: 'Other team' }, otherOrg, otherClient);
    await move('measure', { ownerOrg: otherOrg, client: otherClient });
    // Transitions can share a timestamp. UUID order does not establish insertion order.
    const renewals = (await readLog()).rows.filter(row =>
        row.client_id === pilot && row.from_station === 'research' && row.to_station === 'review_renew',
    );
    assert.deepEqual(renewals.map(row => row.note), ['Contract cycle already completed']);

    await db.exec(`reset role; set role authenticated; set test.org = '${org}'`);
    assert.deepEqual((await readState()).rows.map(row => row.client_id), [pilot]);
    assert.deepEqual((await readLog()).rows.map(row => row.client_id), [pilot, pilot, pilot, pilot]);
    await assert.rejects(move('onboarding'), /permission denied/);
    await assert.rejects(patch({ owner: 'Member' }), /permission denied/);
    for (const table of ['client_station_state', 'client_station_transitions']) {
        await assert.rejects(db.query(`insert into public.${table} default values`), /permission denied/);
        await assert.rejects(db.query(`update public.${table} set client_id = client_id`), /permission denied/);
        await assert.rejects(db.query(`delete from public.${table}`), /permission denied/);
    }
    await db.exec(`set test.org = '${otherOrg}'`);
    assert.deepEqual((await readState()).rows.map(row => row.client_id), [otherClient]);
    assert.deepEqual((await readLog()).rows.map(row => row.client_id), [otherClient]);

    await db.exec('reset role; set role anon');
    await assert.rejects(readState(), /permission denied/);
    await assert.rejects(readLog(), /permission denied/);
    await assert.rejects(move('onboarding'), /permission denied/);
    await assert.rejects(patch({ owner: 'Anon' }), /permission denied/);

    await db.exec(`reset role; delete from public.clients where id = '${pilot}'`);
    await db.exec(seed);
    assert.deepEqual((await readState()).rows.map(row => row.client_id), [otherClient]);
    assert.deepEqual((await readLog()).rows.map(row => row.client_id), [otherClient]);

    const rollback = migration.split('-- Rollback:\n')[1].replace(/^-- /gm, '');
    await db.exec(rollback);
    await assert.rejects(readState(), /does not exist/);
    assert.equal((await db.query('select id from public.clients')).rows.length, 2);
});
