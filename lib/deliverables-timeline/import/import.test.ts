import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { matchClient, normalizeType, parseCalendarMonth } from './csv';
import { runImport } from './run';
import { ABEL_ID, HRIG_ID, type ImportClient, type ImportUser, type ImportWriter } from './types';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
// Expand the trimmed fixture at the original sheet positions (the final row is synthetic).
const fixtureRows = [1, 2, 7, 23, 29, 404, 429, 458, 491, 516, 542, 563, 564];
const tracker = Array<string>(fixtureRows.at(-1)!).fill('');
fixture('tracker.csv').trimEnd().split('\n').forEach((row, index) => { tracker[fixtureRows[index] - 1] = row; });

const input = {
    trackerCsv: tracker.join('\n'),
    overviewCsv: fixture('overview.csv'),
    clients: JSON.parse(fixture('clients.json')) as ImportClient[],
    users: JSON.parse(fixture('users.json')) as ImportUser[],
};

test('HRIG matches all seven sheet rows and seeds only the import-month term', async () => {
    const report = await runImport(input);
    const hrig = report.clients.find(client => client.client?.id === HRIG_ID)!;
    assert.equal(hrig.rowsFound, 7);
    assert.equal(hrig.rowsMatched, 7);
    assert.equal(hrig.noMonthRows, 0);
    assert.equal(hrig.rowsImportable, 7);
    assert.equal(hrig.pieces.length, 7);
    assert.equal(hrig.events.length, 7);
    assert.deepEqual(hrig.stageCounts, { published: 4, delivered: 3 });
    assert.deepEqual(hrig.pieces.map(piece => [
        piece.importSourceRow, piece.contractMonthStart, piece.title, piece.stage, piece.importRaw.col_I,
        piece.assigneeId, piece.contentType,
    ]), [
        [404, '2026-06-04', 'Fractional HR Vs HRIG', 'published', '10/18/2026', ABEL_ID, 'blog'],
        [429, '2026-07-04', 'PEO vs HR Consulting', 'published', '10/19/2026', ABEL_ID, 'blog'],
        [458, '2026-08-04', 'Managed Payroll Why', 'published', '10/20/2026', ABEL_ID, 'blog'],
        [491, '2026-09-04', 'HRIS Implementation', 'published', '10/21/2026', ABEL_ID, 'blog'],
        [516, '2026-10-04', 'HR compliance checklist', 'delivered', '12/10/2026', ABEL_ID, 'blog'],
        [542, '2026-11-04', 'Payroll compliance checklist', 'delivered', '12/10/2026', ABEL_ID, 'blog'],
        [563, '2026-12-04', 'How To Leave a PEO- Transition Guide', 'delivered', '', ABEL_ID, 'blog'],
    ]);
    assert.deepEqual(hrig.events.map(event => event.occurredOn), [
        '2026-10-18', '2026-10-19', '2026-10-20', '2026-10-21', '2026-12-10', '2026-12-10', null,
    ]);
    assert.ok(hrig.events.every((event, index) => event.source === 'import' && !event.datesVerified
        && event.kind === 'import_seed' && event.toStage === hrig.pieces[index].stage
        && event.importSourceRow === hrig.pieces[index].importSourceRow));
    assert.deepEqual(hrig.term, { piecesPerMonth: 1, effectiveFrom: '2026-12-04', allowedTypes: ['blog'] });
    assert.deepEqual(hrig.settings, { publisher: 'team', publisherAssigneeId: ABEL_ID, paceFrom: null });
    assert.equal(hrig.piecesTowardPace, 0);
});

test('reviewed aliases win and the old Swing Inn slug is never used', async () => {
    const oldSwing = 'e052bbcf-9200-4a85-8e97-b49e624a963a';
    for (const name of ['Swing Inn Cafe (2023)', 'Swing Inn Cafe']) {
        const match = matchClient(name, input.clients);
        assert.equal(match.client?.id, 'e6a2c36e-edeb-4cef-adef-0f6c3bcba62f');
        assert.notEqual(match.client?.id, oldSwing);
        assert.equal(matchClient(name, input.clients.filter(client => client.id === oldSwing)).flag, 'UNMATCHED');
    }
    assert.equal(matchClient('Superior Patios (2023)', input.clients).client?.id, '53f98cc8-c670-42ff-9de0-c18e0ef73d2d');
    assert.equal(matchClient('Superior Patios (2022)', input.clients).flag, 'UNMATCHED');
    const report = await runImport(input);
    assert.ok(report.clients.find(client => client.sheetNames.includes('Watch With Tim Thompson'))?.flags.includes('UNMATCHED'));
    assert.ok(report.clients.find(client => client.overviewName === 'Total Comfort')?.flags.includes('NOT_IN_APP'));
    assert.ok(report.clients.find(client => client.client?.name === 'Marathon Finishing')?.flags.includes('CONFLICT'));
});

test('type and month normalization preserves raw cells', () => {
    assert.deepEqual(["Blog ", "FAQ's", "Website FAQ's", 'Service Page', 'Product Page', 'About Page', 'SEO Optimizations', 'unknown'].map(normalizeType),
        ['blog', 'faq', 'faq', 'service_page', 'product_page', 'about_page', 'seo_optimization', 'other']);
    assert.equal(parseCalendarMonth('Jul 2025'), '2025-07');
    assert.equal(parseCalendarMonth('July 2025'), '2025-07');
    assert.equal(parseCalendarMonth('July 25'), null);
});

test('the writer is never called in preview or with fewer than both exact opt-ins', async () => {
    const calls: string[] = [];
    const writer: ImportWriter = { async applyClient(batch) { calls.push(batch.client.id); return true; } };
    for (const mode of [undefined, {}, { dryRun: true, apply: true }, { apply: true }, { dryRun: false }, { dryRun: 'false', apply: true }]) {
        assert.equal((await runImport({ ...input, mode, writer })).mode, 'preview');
    }
    assert.deepEqual(calls, []);
});

test('apply calls one atomic writer operation per client, continues after failure and skips applied clients', async () => {
    const applied = new Map<string, number>();
    const attempted: string[] = [];
    let fail = true;
    const writer: ImportWriter = {
        async applyClient(batch) {
            attempted.push(batch.client.id);
            if (applied.has(batch.client.id)) return false;
            const staged = batch.pieces.length;
            if (fail && batch.client.name === 'Marathon Finishing') throw new Error('simulated failure after staging');
            applied.set(batch.client.id, staged);
            return true;
        },
    };
    const mode = { dryRun: false, apply: true };
    const first = await runImport({ ...input, mode, writer });
    assert.equal(attempted.length, new Set(attempted).size);
    assert.equal(applied.get(HRIG_ID), 7);
    assert.equal(applied.has(input.clients.find(client => client.name === 'Marathon Finishing')!.id), false);
    assert.equal(first.applyResults.filter(result => result.outcome === 'failed').length, 1);
    fail = false;
    attempted.length = 0;
    await runImport({ ...input, mode, writer, appliedClientIds: new Set(applied.keys()), trackerCsv: input.trackerCsv + '\n' });
    assert.equal(attempted.length, 1);
    assert.equal(applied.size, 2);
    const repeated = await runImport({ ...input, mode, writer, appliedClientIds: new Set(applied.keys()) });
    assert.equal(repeated.totals.piecesToCreate, 0);
    assert.equal(repeated.totals.eventsToCreate, 0);
    assert.equal(repeated.totals.termsToSeed, 0);
    await assert.rejects(runImport({ ...input, mode }), /writer is required/);
});

test('an exact Overview match is required for seeding, even when tracker names normalize to the app client', async () => {
    const base = input.clients[0];
    const report = await runImport({
        ...input,
        clients: [{ ...base, name: "Maya's Construction", client_slug: null, launch_date_override: null,
            launch_date: '2026-09-24', blogs_due_per_month: 0 }],
        trackerCsv: 'Client,Deliverables,Blog Title,Account Manager,Due Date,Month,Status,Notes,\nMayas Construction,Blog,Title,1,10/1/2026,Oct 2026,In Progress,,',
        overviewCsv: 'Client,Client ID,Launch Date,Blogs Due/Mo\nMayas Construction,mayasconstruction,9/24/2026,1',
    });
    assert.equal(report.clients.length, 1);
    const client = report.clients[0];
    assert.equal(client.rowsImportable, 1);
    assert.equal(client.term, null);
    assert.deepEqual([client.monthly.app, client.monthly.overview], [0, '1']);
    assert.ok(client.flags.includes('CONFLICT'));
    assert.equal(client.numericManagers, 1);
    assert.equal(client.pieces[0].assigneeId, null);
});

test('placeholders, untitled rows, overdue and unknown assignees get reported', async () => {
    const trackerCsv = [
        'Client,Deliverables,Blog Title,Account Manager,Due Date,Month,Status,Notes,',
        'The HR Innovator Group,FAQ\'s,,2,12/1/2026,December 2026,Not Started,,',
        'The HR Innovator Group,Service Page,,Mireya,12/1/2026,December 2026,Overdue,raw note,Approved',
        'The HR Innovator Group,Other,Unknown date,Abel,,bad month,Waived,,',
    ].join('\n');
    const { clients } = await runImport({ ...input, trackerCsv });
    const hrig = clients.find(client => client.client?.id === HRIG_ID)!;
    assert.equal(hrig.placeholderRows, 1);
    assert.equal(hrig.noMonthRows, 1);
    assert.deepEqual(hrig.unknownManagers, { mireya: 1 });
    assert.equal(hrig.rowsImportable, 1);
    assert.equal(hrig.pieces[0].title, '(untitled, imported)');
    assert.equal(hrig.pieces[0].stage, 'unknown');
    assert.equal(hrig.pieces[0].importRaw.Notes, 'raw note');
    assert.equal(hrig.pieces[0].importRaw.col_I, 'Approved');
    assert.equal(hrig.events[0].occurredOn, null);
    assert.deepEqual(hrig.term?.allowedTypes, ['faq', 'other', 'service_page']);
});

test('the API checks its flag and administrator, then previews with only one apply flag', async () => {
    const { createDeliverablesImportPost } = await import('./route');
    const org = input.clients[0].organization_id;
    const actor = input.users[0].id;
    const request = () => new Request('http://localhost/api/deliverables-timeline/import', {
        method: 'POST',
        body: JSON.stringify({ organizationId: org, trackerCsv: input.trackerCsv, overviewCsv: input.overviewCsv, apply: true }),
    });
    let authorized = 0;
    let runs = 0;
    const dependencies: NonNullable<Parameters<typeof createDeliverablesImportPost>[0]> = {
        enabled: () => true,
        authorize: async () => {
            authorized++;
            return { ok: true, userId: actor, actorName: 'Abel', organizationId: org, organizationName: 'Test', role: 'admin' };
        },
        run: async (body, actorId, mode) => {
            runs++;
            assert.equal(actorId, actor);
            assert.equal(body.organizationId, org);
            assert.deepEqual(mode, { dryRun: true, apply: false });
            return runImport({ ...input, mode });
        },
    };
    assert.equal((await createDeliverablesImportPost({ ...dependencies, enabled: () => false })(request())).status, 404);
    assert.equal(authorized, 0);
    assert.equal((await createDeliverablesImportPost({ ...dependencies,
        authorize: async () => ({ ok: false, status: 403, error: 'Forbidden' }),
    })(request())).status, 403);
    assert.equal(runs, 0);
    const response = await createDeliverablesImportPost(dependencies)(request());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).mode, 'preview');
    assert.equal(runs, 1);
});
