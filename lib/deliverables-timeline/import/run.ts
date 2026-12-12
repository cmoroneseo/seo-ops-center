import { createHash } from 'node:crypto';
import { contractMonthNumberForCalendarMonth, contractMonthStart, currentMonth, launchAnchor } from '../months';
import { IMPORT_LABEL } from '../types';
import {
    matchClient, normalizeStage, normalizeType, overviewForClient, parseCalendarMonth, parseMonthlyCount,
    parseOverview, parseSheetDate, parseTracker, type OverviewRow, type TrackerRow,
} from './csv';
import {
    ABEL_ID, HRIG_ID, IMPORT_CLIENT_ALLOWLIST, IMPORT_DATE, SOURCE_GID, SOURCE_SHEET_ID,
    type ClientReport, type ImportBatch, type ImportClient, type ImportUser, type ImportWriter,
} from './types';

export interface ImportMode {
    dryRun?: unknown;
    apply?: unknown;
}

export interface ImportInput {
    trackerCsv: string;
    overviewCsv: string;
    clients: ImportClient[];
    users: ImportUser[];
    mode?: ImportMode;
    writer?: ImportWriter;
    appliedClientIds?: ReadonlySet<string>;
}

interface TrackerGroup {
    client: ImportClient | null;
    sheetNames: Set<string>;
    match: ClientReport['match'];
    rows: TrackerRow[];
}

export function applyRequested(mode?: ImportMode): boolean {
    return mode?.dryRun === false && mode?.apply === true;
}

function overviewCount(overview?: OverviewRow): number | null {
    if (!overview) return null;
    return parseMonthlyCount(overview.monthly || overview.deliverables);
}

function summarizeClient(
    { client, sheetNames, match, rows }: TrackerGroup,
    overview: OverviewRow | undefined,
    users: ImportUser[],
    alreadyApplied: boolean,
): ClientReport {
    const allowlisted = client !== null && IMPORT_CLIENT_ALLOWLIST.includes(client.id);
    const launch = client ? launchAnchor(client) : null;
    const overviewDate = parseSheetDate(overview?.launch ?? '');
    const monthly = client?.blogs_due_per_month ?? null;
    const count = overviewCount(overview);
    const report: ClientReport = {
        client, sheetNames: [...sheetNames], overviewName: overview?.name ?? null, match,
        launch: { app: launch, overview: overview?.launch || null, overviewDate },
        monthly: { app: monthly, overview: overview?.monthly || null, overviewCount: count,
            overviewDeliverables: overview?.deliverables || null },
        flags: [], notes: [], rowsFound: rows.length, rowsMatched: client ? rows.length : 0, rowsImportable: 0,
        rowsSkippedNotAllowlisted: client && !allowlisted ? rows.length : 0,
        noMonthRows: 0, placeholderRows: 0, numericManagers: 0, unknownManagers: {}, stageCounts: {},
        monthsWithMoreRows: [], monthsWithFewerRows: [], alreadyApplied,
        pieces: [], events: [], term: null, settings: null, piecesTowardPace: 0,
    };
    if (match === 'UNMATCHED' || match === 'AMBIGUOUS' || match === 'NOT_IN_APP') report.flags.push(match);

    const missingLaunch = !launch || /^pending\b/i.test(overview?.launch ?? '');
    const validAppCount = monthly !== null && Number.isInteger(monthly) && monthly >= 0 && monthly <= 32767;
    const launchConflict = !!launch && !!overview?.launch && !missingLaunch && launch !== overviewDate;
    const declaredRecurringCount = parseMonthlyCount(overview?.deliverables ?? '');
    const countConflict = validAppCount && (
        (count !== null && count !== monthly)
        || (declaredRecurringCount !== null && declaredRecurringCount !== monthly)
        || /^campaign\b/i.test(overview?.deliverables ?? '')
        || (!!overview?.monthly && count === null)
        || (count === null && /^no blogs$/i.test(overview?.deliverables ?? ''))
    );
    if (client) {
        if (!allowlisted) report.flags.push('SKIPPED_NOT_ALLOWLISTED');
        if (missingLaunch) report.flags.push('MISSING_LAUNCH');
        if (!validAppCount || count === null) report.flags.push('MISSING_COUNT');
        if (launchConflict || countConflict) report.flags.push('CONFLICT');
        if (client.legacy_deliverables > 0) report.flags.push('OVERLAP_LEGACY');
        if (!overview) report.notes.push('No unique Client Overview row');
        else if (!overview.launch) report.notes.push('Client Overview launch is blank');
        if (monthly === 0 && rows.length) report.notes.push('App cadence is 0 with tracker history');
    }

    const rowCountsByMonth = new Map<string, number>();
    let unknownStageRows = 0;
    let nonDateValues = 0;
    const unknownManagers = new Map<string, number>();
    for (const { raw, rowNumber } of rows) {
        const stage = normalizeStage(raw.Status);
        if (stage === 'unknown') unknownStageRows++;
        const occurredOn = parseSheetDate(raw.col_I);
        if (raw.col_I.trim() && !occurredOn) nonDateValues++;
        const manager = raw['Account Manager'].trim().toLowerCase();
        let assigneeId: string | null = null;
        if (/^[012]$/.test(manager)) report.numericManagers++;
        else if (manager) {
            const candidates = users.filter(user => user.full_name?.trim().toLowerCase().split(/\s+/)[0] === manager);
            if (candidates.length === 1) assigneeId = candidates[0].id;
            else unknownManagers.set(manager, (unknownManagers.get(manager) ?? 0) + 1);
        }
        if (!client) continue;

        const calendar = parseCalendarMonth(raw.Month);
        const monthNumber = !missingLaunch && launch && calendar ? contractMonthNumberForCalendarMonth(launch, calendar) : 0;
        const start = launch && monthNumber > 0 ? contractMonthStart(launch, monthNumber) : null;
        if (start) rowCountsByMonth.set(start, (rowCountsByMonth.get(start) ?? 0) + 1);

        const title = raw['Blog Title'].trim();
        if (!title && stage === 'brief') {
            report.placeholderRows++;
            continue;
        }
        if (!start) {
            report.noMonthRows++;
            continue;
        }

        report.stageCounts[stage] = (report.stageCounts[stage] ?? 0) + 1;
        if (!allowlisted) continue;
        report.pieces.push({
            contractMonthStart: start, title: title || '(untitled, imported)', contentType: normalizeType(raw.Deliverables),
            assigneeId, dueOn: parseSheetDate(raw['Due Date']), notes: raw.Notes || null, stage, origin: 'import',
            sourceLabel: IMPORT_LABEL, importSourceRow: rowNumber, importRaw: raw,
        });
        report.events.push({ importSourceRow: rowNumber, source: 'import', kind: 'import_seed', toStage: stage, datesVerified: false, occurredOn });
    }
    report.rowsImportable = report.pieces.length;
    if (report.noMonthRows) report.notes.push(`${report.noMonthRows} non-placeholder rows have no matching contract month`);
    report.unknownManagers = Object.fromEntries(unknownManagers);
    if (unknownStageRows) report.notes.push(`${unknownStageRows} tracker rows with unknown stage`);
    if (nonDateValues) report.notes.push(`${nonDateValues} non-date column I values in tracker rows`);

    if (monthly !== null) {
        for (const [start, count] of [...rowCountsByMonth].sort(([a], [b]) => a.localeCompare(b))) {
            const difference = { start, rows: count, owed: monthly };
            if (count > monthly) report.monthsWithMoreRows.push(difference);
            if (count < monthly) report.monthsWithFewerRows.push(difference);
        }
    }

    if (!allowlisted || !rows.length) return report;
    const importMonth = launch && !missingLaunch ? currentMonth(launch, IMPORT_DATE) : null;
    if (importMonth && launch === overviewDate && validAppCount && count === monthly && !countConflict) {
        report.term = { effectiveFrom: importMonth.start, piecesPerMonth: monthly,
            allowedTypes: [...new Set(rows.map(row => normalizeType(row.raw.Deliverables)))].sort() };
    }
    if (client?.id === HRIG_ID && importMonth) {
        report.settings = { publisher: 'team', publisherAssigneeId: ABEL_ID, paceFrom: null };
    }
    return report;
}

// The one-time pilot must not consume its import slot with a partial or different batch.
function flagIncompletePilot(report: ClientReport, users: readonly ImportUser[]) {
    if (report.client?.id !== HRIG_ID || report.alreadyApplied || !report.rowsFound) return;
    const { term, settings, pieces, events, stageCounts } = report;
    const blockers: string[] = [];
    if (term?.effectiveFrom !== '2026-12-04' || term.piecesPerMonth !== 1
        || term.allowedTypes.length !== 1 || term.allowedTypes[0] !== 'blog') {
        blockers.push('The expected one-blog monthly term starting December 4, 2026 was not confirmed in the app and Overview.');
    }
    if (report.rowsFound !== 7 || pieces.length !== 7 || events.length !== 7
        || stageCounts.published !== 4 || stageCounts.delivered !== 3) {
        blockers.push('Expected seven historical pieces and events: four marked published and three delivered.');
    }
    if (settings?.publisher !== 'team' || settings.publisherAssigneeId !== ABEL_ID
        || settings.paceFrom !== null || !users.some(user => user.id === ABEL_ID)) {
        blockers.push('The expected team publisher must be an organization member, with no imported history counted toward pace.');
    }
    if (blockers.length) {
        report.flags.push('PILOT_IMPORT_BLOCKED');
        report.notes.push(...blockers);
    }
}

export async function runImport(input: ImportInput) {
    const apply = applyRequested(input.mode);
    const writer = input.writer;
    if (apply && !writer) throw new Error('An atomic writer is required to apply the import');
    const tracker = parseTracker(input.trackerCsv);
    if (!tracker.length) throw new Error('Deliverables Tracker CSV has no data rows');
    const overview = parseOverview(input.overviewCsv);
    const snapshotSha256 = createHash('sha256').update(input.trackerCsv).digest('hex');

    const groups = new Map<string, TrackerGroup>(input.clients.map(client => [
        client.id, { client, sheetNames: new Set(), match: null, rows: [] },
    ]));
    const nameMatches = new Map<string, ReturnType<typeof matchClient>>();
    for (const row of tracker) {
        const name = row.raw.Client.trim();
        const match = nameMatches.get(name) ?? matchClient(name, input.clients);
        nameMatches.set(name, match);
        const key = match.client?.id ?? `sheet:${name}`;
        const group: TrackerGroup = groups.get(key) ?? { client: null, sheetNames: new Set(), match: null, rows: [] };
        group.sheetNames.add(name);
        group.rows.push(row);
        // A client with several sheet names may have more than one match method.
        group.match = group.match === 'alias' ? 'alias' : match.method ?? match.flag;
        groups.set(key, group);
    }

    const usedOverview = new Set<OverviewRow>();
    const clients = [...groups.values()].map(group => {
        const details = group.client ? overviewForClient(group.client, overview)
            : overview.find(row => group.sheetNames.has(row.name));
        if (details) usedOverview.add(details);
        const report = summarizeClient(group, details, input.users, input.appliedClientIds?.has(group.client?.id ?? '') ?? false);
        if (group.client && !details) {
            const candidates = overview.filter(row => group.sheetNames.has(row.name));
            if (candidates.length === 1) {
                const candidate = candidates[0];
                usedOverview.add(candidate);
                report.overviewName = candidate.name;
                report.launch.overview = candidate.launch || null;
                report.launch.overviewDate = parseSheetDate(candidate.launch);
                report.monthly.overview = candidate.monthly || null;
                report.monthly.overviewCount = overviewCount(candidate);
                report.monthly.overviewDeliverables = candidate.deliverables || null;
                if (report.monthly.overviewCount !== null && report.monthly.overviewCount !== report.monthly.app) {
                    report.flags.push('CONFLICT');
                }
                report.notes.push('Comparison for review only: tracker and Overview agree on the name, but Overview matches neither the exact app name nor app slug');
            }
        }
        flagIncompletePilot(report, input.users);
        return report;
    });
    for (const row of overview) {
        if (!usedOverview.has(row) && (overviewCount(row) ?? 0) > 0
            && !input.clients.some(client => client.name === row.name || (row.clientSlug && row.clientSlug === client.client_slug))) {
            clients.push(summarizeClient({ client: null, sheetNames: new Set(), rows: [], match: 'NOT_IN_APP' }, row, input.users, false));
        }
    }
    clients.sort((a, b) => reportName(a).localeCompare(reportName(b)));

    const batches: ImportBatch[] = clients.flatMap(report => {
        const { client, pieces, events, settings, term } = report;
        return client && IMPORT_CLIENT_ALLOWLIST.includes(client.id) && !report.alreadyApplied
            && !report.flags.includes('PILOT_IMPORT_BLOCKED')
            && (pieces.length > 0 || (term?.piecesPerMonth ?? 0) > 0 || settings)
            ? [{ client, snapshotSha256, report, pieces, events, term, settings }]
            : [];
    });
    const applyResults: { clientId: string; outcome: 'applied' | 'already_applied' | 'failed' }[] = [];
    if (apply && writer) {
        for (const batch of batches) {
            try {
                const committed = await writer.applyClient(batch);
                applyResults.push({ clientId: batch.client.id, outcome: committed ? 'applied' : 'already_applied' });
            } catch {
                applyResults.push({ clientId: batch.client.id, outcome: 'failed' });
            }
        }
    }

    const sum = (value: (report: ClientReport) => number) => clients.reduce((total, client) => total + value(client), 0);
    const batchSum = (value: (batch: ImportBatch) => number) => batches.reduce((total, batch) => total + value(batch), 0);
    return {
        mode: apply ? 'apply' as const : 'preview' as const,
        importDate: IMPORT_DATE, sourceSheetId: SOURCE_SHEET_ID, gid: SOURCE_GID, snapshotSha256,
        clients,
        totals: {
            rowsRead: tracker.length,
            trackerPlaceholderRows: tracker.filter(row => !row.raw['Blog Title'].trim() && normalizeStage(row.raw.Status) === 'brief').length,
            clientsMatched: clients.filter(client => client.rowsMatched > 0).length,
            clientsUnmatched: clients.filter(client => client.match === 'UNMATCHED').length,
            clientsAmbiguous: clients.filter(client => client.match === 'AMBIGUOUS').length,
            clientsSkippedNotAllowlisted: clients.filter(client => client.rowsSkippedNotAllowlisted > 0).length,
            rowsMatched: sum(client => client.rowsMatched),
            rowsImportable: sum(client => client.rowsImportable),
            rowsSkippedNotAllowlisted: sum(client => client.rowsSkippedNotAllowlisted),
            rowsUnmatched: sum(client => client.match === 'UNMATCHED' ? client.rowsFound : 0),
            rowsAmbiguous: sum(client => client.match === 'AMBIGUOUS' ? client.rowsFound : 0),
            rowsWithoutMonth: sum(client => client.noMonthRows),
            placeholdersSkipped: sum(client => client.placeholderRows),
            numericManagersIgnored: sum(client => client.numericManagers),
            unknownManagers: sum(client => Object.values(client.unknownManagers).reduce((a, b) => a + b, 0)),
            clientsAlreadyApplied: clients.filter(client => client.alreadyApplied).length,
            candidateBatches: batches.length,
            piecesToCreate: batchSum(batch => batch.pieces.length),
            eventsToCreate: batchSum(batch => batch.events.length),
            termsToSeed: batchSum(batch => batch.term ? 1 : 0),
            settingsToSeed: batchSum(batch => batch.settings ? 1 : 0),
        },
        needsAPerson: clients.filter(client => client.flags.some(flag => flag !== 'SKIPPED_NOT_ALLOWLISTED')
            || client.notes.length > 0 || Object.keys(client.unknownManagers).length > 0)
            .map(client => ({ name: reportName(client), flags: client.flags, notes: client.notes, unknownManagers: client.unknownManagers })),
        noTrackerRows: clients.filter(client => !client.rowsFound).map(reportName),
        candidateClientIds: batches.map(batch => batch.client.id),
        applyResults,
    };
}

export function reportName(report: ClientReport): string {
    return report.client?.name ?? report.overviewName ?? report.sheetNames[0] ?? 'Unknown client';
}

export type ImportReport = Awaited<ReturnType<typeof runImport>>;
