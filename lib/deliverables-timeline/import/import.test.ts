import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { matchClient, normalizeType, parseCalendarMonth } from './csv';
import { renderImportMarkdown } from './report';
import { runImport } from './run';
import { rpcImportWriter } from './store';
import { ABEL_ID, HRIG_ID, type ImportBatch, type ImportClient, type ImportUser, type ImportWriter } from './types';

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

test('only HRIG tracker rows are importable in the trimmed fixture, with other matched clients reported for review', async () => {
    const report = await runImport(input);
    assert.deepEqual(report.candidateClientIds, [HRIG_ID]);
    const { totals } = report;
    assert.deepEqual([
        totals.candidateBatches, totals.rowsImportable, totals.piecesToCreate, totals.eventsToCreate,
        totals.termsToSeed, totals.settingsToSeed,
    ], [1, 7, 7, 7, 1, 1]);
    const matched = report.clients.filter(client => client.rowsMatched > 0);
    const hrig = matched.find(client => client.client?.id === HRIG_ID)!;
    assert.ok(!hrig.flags.includes('SKIPPED_NOT_ALLOWLISTED'));
    assert.equal(hrig.rowsSkippedNotAllowlisted, 0);
    assert.equal(totals.rowsMatched, 11);
    assert.equal(totals.rowsSkippedNotAllowlisted, 4);
    assert.equal(totals.rowsSkippedNotAllowlisted, totals.rowsMatched - hrig.rowsMatched);
    assert.equal(totals.clientsSkippedNotAllowlisted, 3);

    for (const client of report.clients.filter(client => client.client && client.client.id !== HRIG_ID)) {
        assert.ok(client.flags.includes('SKIPPED_NOT_ALLOWLISTED'));
        assert.equal(client.rowsSkippedNotAllowlisted, client.rowsMatched);
        assert.equal(client.rowsImportable, 0);
        assert.deepEqual(client.pieces, []);
        assert.deepEqual(client.events, []);
        assert.equal(client.term, null);
        assert.equal(client.settings, null);
    }
    const markdown = renderImportMarkdown(report, report);
    assert.match(markdown, /\| rows skipped not allowlisted \| 4 \|/);
    assert.match(markdown, /\| clients skipped not allowlisted \| 3 \|/);
    assert.match(markdown, /\| Marathon Finishing \|[^\n]*SKIPPED_NOT_ALLOWLISTED[^\n]*not importable \(allowlist\)/);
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

test('apply calls the atomic writer once for HRIG only, including on failure and retry, and skips applied batches', async () => {
    const applied = new Map<string, number>();
    const attempted: string[] = [];
    let fail = true;
    const writer: ImportWriter = {
        async applyClient(batch) {
            attempted.push(batch.client.id);
            if (applied.has(batch.client.id)) return false;
            const staged = batch.pieces.length;
            if (fail) throw new Error('simulated failure after staging');
            applied.set(batch.client.id, staged);
            return true;
        },
    };
    const mode = { dryRun: false, apply: true };
    const first = await runImport({ ...input, mode, writer });
    assert.deepEqual(attempted, [HRIG_ID]);
    assert.equal(applied.size, 0);
    assert.deepEqual(first.applyResults, [{ clientId: HRIG_ID, outcome: 'failed' }]);
    fail = false;
    attempted.length = 0;
    const retry = await runImport({ ...input, mode, writer });
    assert.deepEqual(attempted, [HRIG_ID]);
    assert.deepEqual([...applied], [[HRIG_ID, 7]]);
    assert.deepEqual(retry.applyResults, [{ clientId: HRIG_ID, outcome: 'applied' }]);
    attempted.length = 0;
    const raced = await runImport({ ...input, mode, writer });
    assert.deepEqual(attempted, [HRIG_ID]);
    assert.deepEqual(raced.applyResults, [{ clientId: HRIG_ID, outcome: 'already_applied' }]);
    attempted.length = 0;
    const repeated = await runImport({ ...input, mode, writer, appliedClientIds: new Set([HRIG_ID]), trackerCsv: input.trackerCsv + '\n' });
    assert.deepEqual(attempted, []);
    assert.equal(repeated.totals.candidateBatches, 0);
    assert.equal(repeated.totals.piecesToCreate, 0);
    assert.equal(repeated.totals.eventsToCreate, 0);
    assert.equal(repeated.totals.termsToSeed, 0);
    assert.equal(repeated.totals.settingsToSeed, 0);
    await assert.rejects(runImport({ ...input, mode }), /writer is required/);
});

test('apply writes nothing when HRIG is absent from the roster or tracker rows', async () => {
    const calls: string[] = [];
    const writer: ImportWriter = { async applyClient(batch) { calls.push(batch.client.id); return true; } };
    const mode = { dryRun: false, apply: true };
    const absent = await runImport({ ...input, mode, writer, clients: input.clients.filter(client => client.id !== HRIG_ID) });
    assert.deepEqual(absent.candidateClientIds, []);
    const unmatched = absent.clients.find(client => client.sheetNames.includes('The HR Innovator Group'))!;
    assert.ok(unmatched.flags.includes('UNMATCHED'));
    assert.equal(unmatched.rowsSkippedNotAllowlisted, 0);
    const wrongClient = await runImport({ ...input, mode, writer,
        trackerCsv: input.trackerCsv.split('\n').filter(row => !row.startsWith('The HR Innovator Group,')).join('\n'),
    });
    assert.deepEqual(wrongClient.candidateClientIds, []);
    assert.deepEqual(calls, []);
});

test('the RPC writer refuses a client outside the hard allowlist before calling the RPC', async () => {
    const report = await runImport(input);
    const hrig = report.clients.find(entry => entry.client?.id === HRIG_ID)!;
    const { client, pieces, events, term, settings } = hrig;
    const batch: ImportBatch = { client: client!, snapshotSha256: report.snapshotSha256, report: hrig, pieces, events, term, settings };
    const other = input.clients.find(entry => entry.id !== HRIG_ID)!;
    const calledFor: string[] = [];
    const admin = {
        async rpc(_name: string, args: { p_client_id: string }) {
            calledFor.push(args.p_client_id);
            return { data: true, error: null };
        },
    } as unknown as Parameters<typeof rpcImportWriter>[0];
    const writer = rpcImportWriter(admin, client!.organization_id, ABEL_ID);
    await assert.rejects(writer.applyClient({ ...batch, client: other }), /allowlist/i);
    assert.deepEqual(calledFor, []);
    assert.equal(await writer.applyClient(batch), true);
    assert.deepEqual(calledFor, [HRIG_ID]);
});

test('an allowlisted client still needs an exact Overview match for seeding when tracker names normalize to the app client', async () => {
    const base = input.clients[0];
    const report = await runImport({
        ...input,
        clients: [{ ...base, id: HRIG_ID, name: "Maya's Construction", client_slug: null, launch_date_override: null,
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

test('HRIG dry run accepts the displayed launch date and an Overview without Client ID', async () => {
    const overviewCsv = 'Client,Launch Date,Deliverables,Blogs Due/Mo\nThe HR Innovator Group,"Jun 4, 2026",1x/month,1';
    const report = await runImport({ ...input, overviewCsv });
    assert.deepEqual(report.candidateClientIds, [HRIG_ID]);
    const hrig = report.clients.find(client => client.client?.id === HRIG_ID)!;
    assert.deepEqual(hrig.term, { piecesPerMonth: 1, effectiveFrom: '2026-12-04', allowedTypes: ['blog'] });
    assert.deepEqual(hrig.stageCounts, { published: 4, delivered: 3 });
    assert.equal(hrig.events.filter(event => !event.datesVerified).length, 7);
    assert.equal(hrig.settings?.publisherAssigneeId, ABEL_ID);
    assert.equal(hrig.piecesTowardPace, 0);
});

test('HRIG rejects an incomplete or changed pilot before calling the writer', async () => {
    const overview = (date: string, count = 1) =>
        `Client,Client ID,Launch Date,Blogs Due/Mo,Deliverables\nThe HR Innovator Group,,"${date}",${count},${count}x/month`;
    const hrig = input.clients.find(client => client.id === HRIG_ID)!;
    const variants = [
        { overviewCsv: overview('Pending') },
        { overviewCsv: overview('June 31, 2026') },
        { overviewCsv: overview('Jun 5, 2026') },
        { overviewCsv: overview('6/4/2026', 2), clients: [{ ...hrig, blogs_due_per_month: 2 }] },
        { trackerCsv: input.trackerCsv.replace('Fractional HR Vs HRIG', '').replace(/[^\n]*PEO vs HR Consulting[^\n]*/, '') },
        { users: input.users.filter(user => user.id !== ABEL_ID) },
    ];
    let writes = 0;
    const writer: ImportWriter = { async applyClient() { writes++; return true; } };
    for (const override of variants) {
        const preview = await runImport({ ...input, ...override });
        const apply = await runImport({ ...input, ...override, mode: { dryRun: false, apply: true }, writer });
        for (const report of [preview, apply]) {
            assert.deepEqual(report.candidateClientIds, []);
            assert.equal(report.totals.piecesToCreate, 0);
            assert.ok(report.clients.find(client => client.client?.id === HRIG_ID)?.flags.includes('PILOT_IMPORT_BLOCKED'));
        }
        assert.equal(writes, 0);
    }
});

test('the API returns an actionable rejection for a blocked apply', async () => {
    const { createDeliverablesImportPost } = await import('./route');
    const org = input.clients[0].organization_id;
    const overviewCsv = 'Client,Launch Date,Blogs Due/Mo\nThe HR Innovator Group,Pending,1';
    let writes = 0;
    const post = createDeliverablesImportPost({
        enabled: () => true,
        authorize: async () => ({ ok: true, userId: ABEL_ID, actorName: 'Abel', organizationId: org, organizationName: 'Test', role: 'admin' }),
        run: (body, _actorId, mode) => runImport({ ...input, ...body, mode,
            writer: { async applyClient() { writes++; return true; } },
        }),
    });
    const response = await post(new Request('http://localhost/api/deliverables-timeline/import', {
        method: 'POST',
        body: JSON.stringify({ organizationId: org, trackerCsv: input.trackerCsv, overviewCsv, dryRun: false, apply: true }),
    }));
    assert.equal(response.status, 422);
    const report = await response.json();
    assert.match(report.needsAPerson.find((client: { name: string }) => client.name === 'The HR Innovator Group').notes.join(' '),
        /one-blog monthly term starting December 4, 2026/);
    assert.equal(writes, 0);
});

test('enabling History for HRIG does not reopen the import route', async () => {
    const { createDeliverablesImportPost } = await import('./route');
    const keys = ['DELIVERABLES_TIMELINE_ENABLED', 'DELIVERABLES_TIMELINE_CLIENT_IDS', 'DELIVERABLES_TIMELINE_IMPORT_ENABLED'] as const;
    const saved = keys.map(key => process.env[key]);
    process.env.DELIVERABLES_TIMELINE_ENABLED = 'true';
    process.env.DELIVERABLES_TIMELINE_CLIENT_IDS = HRIG_ID;
    try {
        for (const disabled of [undefined, 'false', 'TRUE']) {
            if (disabled === undefined) delete process.env.DELIVERABLES_TIMELINE_IMPORT_ENABLED;
            else process.env.DELIVERABLES_TIMELINE_IMPORT_ENABLED = disabled;
            const response = await createDeliverablesImportPost()(new Request('http://localhost/api/deliverables-timeline/import', {
                method: 'POST',
                body: JSON.stringify({ organizationId: input.clients[0].organization_id,
                    trackerCsv: input.trackerCsv, overviewCsv: input.overviewCsv, dryRun: false, apply: true }),
            }));
            assert.equal(response.status, 404);
            assert.equal(response.headers.get('cache-control'), 'no-store');
        }
    } finally {
        keys.forEach((key, index) => {
            if (saved[index] === undefined) delete process.env[key];
            else process.env[key] = saved[index];
        });
    }
});
