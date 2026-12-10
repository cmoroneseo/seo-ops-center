import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { contentTypes, stages } from './deliverables-timeline/types';

const specifications = [
    ['177_deliverable_client_settings', 'client_content_terms', 'client_deliverable_settings', 'client_deliverable_setting_changes'],
    ['178_deliverable_pieces_events', 'deliverable_import_batches', 'deliverable_pieces', 'deliverable_stage_events'],
] as const;
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

for (const [name, ...tables] of specifications) {
    test(`${name} is additive, replayable, tenant-scoped and mirrored`, () => {
        const sql = readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');
        assert.ok(schema.includes(sql.trim()));
        const code = sql.replace(/--[^\n]*/g, '');
        assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\balter\s+table[^;]*\bdrop\b/i);
        for (const [, target] of code.matchAll(/\b(?:alter table|update)\s+public\.(\w+)/gi)) {
            assert.ok(tables.some(table => table === target), `unexpected existing table modified: ${target}`);
        }
        for (const table of tables) {
            assert.match(code, new RegExp(`create table if not exists public\\.${table}\\b`, 'i'));
            assert.match(code, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
            assert.match(code, new RegExp(`if not exists[\\s\\S]*pg_policies[\\s\\S]*tablename = '${table}'[\\s\\S]*using \\(organization_id in \\(select public.get_user_org_ids\\(\\)\\)\\)`, 'i'));
            assert.match(code, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated, service_role`, 'i'));
        }
        for (const [, trigger] of code.matchAll(/create trigger (\w+)/gi)) {
            assert.match(code, new RegExp(`drop trigger if exists ${trigger} on `));
        }
        if (name.startsWith('177')) {
            assert.match(code, /before update or delete on public\.client_content_terms/);
            assert.match(code, /to_jsonb\(new\) - 'superseded_at'/);
            assert.match(code, /before update or delete on public\.client_deliverable_setting_changes/);
            assert.match(code, /source in \('app', 'seeded'\)/);
            assert.ok(code.includes(`array[${contentTypes.map(type => `'${type}'`).join(', ')}]`));
        } else {
            const stageCheck = `in (${stages.map(stage => `'${stage}'`).join(', ')})`;
            for (const column of ['stage', 'from_stage', 'to_stage']) assert.ok(code.includes(`${column} ${stageCheck}`));
            assert.match(code, /origin in \('app', 'import'\)/);
            assert.match(code, /source in \('app', 'import', 'system'\)/);
            assert.match(code, /before update or delete on public\.deliverable_stage_events/);
            assert.match(code, /pg_constraint[\s\S]+unique \(import_batch_id, import_source_row\)/);
            assert.match(code, /on public\.deliverable_pieces \(client_id, contract_month_start\)/);
            assert.match(code, /revoke all on function public\.apply_deliverable_import[^;]+from public, anon, authenticated, service_role/);
            assert.match(code, /grant execute on function public\.apply_deliverable_import[^;]+to service_role/);
        }
    });
}

test('the service-only RPC rolls back an entire client batch and preserves append-only audit', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    const orgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const actorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const clientId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const otherClient = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    try {
        await db.exec(`
            create role anon; create role authenticated; create role service_role bypassrls;
            create table organizations (id uuid primary key);
            create table users (id uuid primary key);
            create table organization_members (organization_id uuid, user_id uuid, role text);
            create table clients (
                id uuid primary key, organization_id uuid, launch_date date, launch_date_override date, blogs_due_per_month numeric
            );
            create function get_user_org_ids() returns setof uuid language sql as $$
                select current_setting('test.organization_id', true)::uuid;
            $$;
            insert into organizations values ('${orgId}');
            insert into users values ('${actorId}');
            insert into organization_members values ('${orgId}', '${actorId}', 'owner');
            insert into clients values
                ('${clientId}', '${orgId}', '2026-01-31', '2026-06-04', 1),
                ('${otherClient}', '${orgId}', '2026-06-04', null, 1);
        `);
        for (const [name] of specifications) {
            const sql = readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');
            await db.exec(sql);
            await db.exec(sql);
        }

        const query = 'select apply_deliverable_import($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as applied';
        const piece = {
            contract_month_start: '2026-06-04', title: 'Example', content_type: 'blog', assignee_id: actorId,
            stage: 'published', import_source_row: 404, import_raw: { col_I: '10/18/2026' }, occurred_on: '2026-10-18',
        };
        const args = [
            orgId, clientId, actorId, 'snapshot', '125462089', 'a'.repeat(64), 1, '2026-06-04', '{}',
            JSON.stringify([piece]), JSON.stringify({ effectiveFrom: '2026-12-04', piecesPerMonth: 1, allowedTypes: ['blog'] }),
            JSON.stringify({ publisher: 'team', publisherAssigneeId: actorId, paceFrom: null }),
        ];
        await db.exec('set role anon');
        await assert.rejects(db.query(query, args), /permission denied/);
        await db.exec('reset role; set role authenticated');
        await assert.rejects(db.query(query, args), /permission denied/);
        await db.exec('reset role; set role service_role');
        await assert.rejects(db.query(`insert into client_content_terms (client_id) values ('${clientId}')`), /permission denied/);
        await assert.rejects(db.query(query, args.with(10, JSON.stringify({ effectiveFrom: '2026-12-05', piecesPerMonth: 1 }))), /contract month/);
        await assert.rejects(db.query(query, args.with(9, JSON.stringify([piece, piece]))), /unique constraint/);
        assert.deepEqual((await db.query('select id from deliverable_import_batches')).rows, []);
        assert.deepEqual((await db.query('select id from deliverable_pieces')).rows, []);
        assert.deepEqual((await db.query('select id from deliverable_stage_events')).rows, []);

        assert.deepEqual((await db.query(query, args)).rows, [{ applied: true }]);
        assert.deepEqual((await db.query(query, args.with(5, 'b'.repeat(64)))).rows, [{ applied: false }]);
        await assert.rejects(db.query(query, args.with(1, otherClient).with(9, JSON.stringify([piece, piece]))), /unique constraint/);
        assert.deepEqual((await db.query('select client_id from deliverable_import_batches')).rows, [{ client_id: clientId }]);
        assert.deepEqual((await db.query(`
            select p.stage, e.to_stage, e.source, e.dates_verified, e.occurred_on::text
            from deliverable_pieces p join deliverable_stage_events e on e.piece_id = p.id
        `)).rows, [{ stage: 'published', to_stage: 'published', source: 'import', dates_verified: false, occurred_on: '2026-10-18' }]);
        assert.deepEqual((await db.query('select field from client_deliverable_setting_changes order by field')).rows,
            [{ field: 'publisher' }, { field: 'publisher_assignee_id' }]);

        await db.exec(`reset role; set role authenticated; set test.organization_id = '${orgId}'`);
        assert.equal((await db.query('select id from deliverable_pieces')).rows.length, 1);
        await db.exec("set test.organization_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'");
        assert.deepEqual((await db.query('select id from deliverable_pieces')).rows, []);
        await db.exec('reset role');
        for (const table of ['deliverable_stage_events', 'client_deliverable_setting_changes']) {
            await assert.rejects(db.query(`update ${table} set id = id`), /append-only/);
            await assert.rejects(db.query(`delete from ${table}`), /append-only/);
        }
        await assert.rejects(db.query('delete from client_content_terms'), /cannot be deleted/);
        await assert.rejects(db.query('update client_content_terms set pieces_per_month = 2'), /can only be superseded/);
        await db.query('update client_content_terms set superseded_at = now()');
        await assert.rejects(db.query('update client_content_terms set superseded_at = null'), /can only be superseded/);
    } finally {
        await db.close();
    }
});
