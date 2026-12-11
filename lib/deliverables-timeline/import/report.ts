import { reportName, type ImportReport } from './run';
import { HRIG_ID } from './types';

function cell(value: string | number | null | undefined): string {
    return value === null || value === undefined || value === '' ? '—'
        : String(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
}

function tableRow(values: (string | number | null | undefined)[]): string {
    return `| ${values.map(cell).join(' | ')} |`;
}

export function renderImportMarkdown(report: ImportReport, replay: ImportReport): string {
    const lines = [
        '# Client Deliverables timeline dry run',
        '',
        `Snapshot SHA-256 \`${report.snapshotSha256}\` · ${report.totals.rowsRead} data rows · import date ${report.importDate}`,
        '',
        '## Totals',
        '',
        '| Measure | Count |',
        '| --- | ---: |',
        ...Object.entries(report.totals).map(([key, value]) => tableRow([key.replace(/([A-Z])/g, ' $1').toLowerCase(), value])),
        '',
        '## Per-client cross-check',
        '',
        'App and Overview values and tracker diagnostics are for review. Month comparisons use the app count. Historical months before the first term have unknown owed counts.',
        'The allowlist skip totals count matched clients with tracker rows and all of their rows.',
        'The placeholder skip count covers matched clients. Placeholders for unmatched clients are counted under unmatched rows.',
        '',
        '| Client | Tracker name | Match and client ID / slug | App launch | Overview launch | App N | Overview Blogs Due/Mo | Overview Deliverables | Found / importable | Rows skipped by allowlist | No month / placeholder | Tracker stages | More / fewer months | Flags | Import scope |',
        '| --- | --- | --- | --- | --- | ---: | --- | --- | --- | ---: | --- | --- | --- | --- | --- |',
        ...report.clients.map(client => tableRow([
            reportName(client), client.sheetNames.join(', '),
            [client.match, client.client?.id, client.client?.client_slug].filter(Boolean).join(' / '),
            client.launch.app, client.launch.overview, client.monthly.app, client.monthly.overview,
            client.monthly.overviewDeliverables, `${client.rowsFound} / ${client.rowsImportable}`,
            client.rowsSkippedNotAllowlisted, `${client.noMonthRows} / ${client.placeholderRows}`,
            Object.entries(client.stageCounts).map(([stage, count]) => `${stage} ${count}`).join(', '),
            `${client.monthsWithMoreRows.length} / ${client.monthsWithFewerRows.length}`, client.flags.join(', '),
            client.flags.includes('SKIPPED_NOT_ALLOWLISTED') ? 'Review only · not importable (allowlist)' : null,
        ])),
        '',
        '## Needs a person',
        '',
        '| Client | Flags | Details |',
        '| --- | --- | --- |',
        ...report.needsAPerson.map(client => tableRow([
            client.name, client.flags.join(', '),
            [...client.notes, ...Object.entries(client.unknownManagers).map(([name, count]) => `No unique assignee for ${name} (${count})`)].join(' · '),
        ])),
        '',
        '## No tracker rows',
        '',
        ...report.noTrackerRows.map(name => `- ${cell(name)}`),
        '',
        '## Idempotence',
        '',
        `Replayed the same snapshot with its candidate batches marked applied. The second preview reported **${replay.totals.piecesToCreate} new pieces**, **${replay.totals.eventsToCreate} new events**, **${replay.totals.termsToSeed} new terms** and **${replay.totals.settingsToSeed} new settings**.`,
    ];

    const hrig = report.clients.find(client => client.client?.id === HRIG_ID);
    if (hrig) {
        lines.push(
            '', '## The HR Innovator Group (HRIG)', '',
            `${hrig.rowsFound} found · ${hrig.rowsMatched} matched · ${hrig.noMonthRows} no-month · ${hrig.pieces.length} pieces · ${hrig.events.length} import events · ${Number(!!hrig.term)} term · ${hrig.piecesTowardPace} pieces toward pace`,
            '',
            '| Sheet row | Month starts | Title | Sheet status → stage | Column I | Event occurred on (unverified) | Type | Assignee |',
            '| ---: | --- | --- | --- | --- | --- | --- | --- |',
            ...hrig.pieces.map((piece, index) => tableRow([
                piece.importSourceRow, piece.contractMonthStart, piece.title,
                `${piece.importRaw.Status} → ${piece.stage}`, piece.importRaw.col_I, hrig.events[index].occurredOn,
                piece.contentType, piece.assigneeId,
            ])),
            '',
            `Term N=${hrig.term?.piecesPerMonth ?? 'unknown'} effective ${hrig.term?.effectiveFrom ?? '—'}. Publisher ${hrig.settings?.publisher ?? 'unset'} / ${hrig.settings?.publisherAssigneeId ?? '—'}. Pace from ${hrig.settings?.paceFrom ?? 'null'}.`,
        );
    }

    return lines.join('\n') + '\n';
}
