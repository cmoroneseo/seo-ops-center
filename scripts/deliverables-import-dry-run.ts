import { readFileSync, writeFileSync } from 'node:fs';
import { renderImportMarkdown } from '../lib/deliverables-timeline/import/report';
import { runImport } from '../lib/deliverables-timeline/import/run';
import type { ImportClient, ImportUser } from '../lib/deliverables-timeline/import/types';

const notes = new URL('../../deliverables-s1-notes/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, notes), 'utf8');

async function main() {
    const input = {
        trackerCsv: read('deliverables-tracker-snapshot-2026-12-10.csv'),
        overviewCsv: read('client-overview-snapshot-2026-12-10.csv'),
        clients: JSON.parse(read('prod-clients-2026-12-10.json')) as ImportClient[],
        users: JSON.parse(read('users-2026-12-10.json')) as ImportUser[],
    };
    const report = await runImport(input);
    const replay = await runImport({ ...input, appliedClientIds: new Set(report.candidateClientIds) });
    const idempotence = {
        snapshotSha256: replay.snapshotSha256,
        simulatedAppliedClientIds: report.candidateClientIds,
        newPieces: replay.totals.piecesToCreate,
        newEvents: replay.totals.eventsToCreate,
        newTerms: replay.totals.termsToSeed,
        newSettings: replay.totals.settingsToSeed,
    };
    if (idempotence.newPieces + idempotence.newEvents + idempotence.newTerms + idempotence.newSettings !== 0) {
        throw new Error('The simulated replay would create new records');
    }
    writeFileSync(new URL('dry-run-report.json', notes), JSON.stringify({ ...report, idempotence }, null, 2) + '\n');
    writeFileSync(new URL('dry-run-report.md', notes), renderImportMarkdown(report, replay));
    console.log(`SHA-256 ${report.snapshotSha256} · ${report.totals.rowsRead} data rows`);
    console.log(`${report.totals.piecesToCreate} pieces · ${report.totals.eventsToCreate} events · ${report.totals.termsToSeed} terms · 0 new rows on replay`);
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
