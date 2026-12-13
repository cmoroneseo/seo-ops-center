import type { ContentType, Stage } from '../types';

export const HRIG_ID = '433e960a-ef3d-4d8c-9023-998baaf17197';
// Carlos, Dec 10 at 3:51 PM PT: one-time sheet import for HRIG only.
export const IMPORT_CLIENT_ALLOWLIST: readonly string[] = Object.freeze([HRIG_ID]);
export const ABEL_ID = 'c8219b94-acfe-400a-881e-ab56b7266644';
export const IMPORT_DATE = '2026-12-10';
export const SOURCE_SHEET_ID = '1ryACcUACX5rixXNiLC3V9O4cY5EHU_-VMeunHVnR-XQ';
export const SOURCE_GID = '125462089';

export interface ImportClient {
    id: string;
    organization_id: string;
    name: string;
    client_slug: string | null;
    launch_date: string | null;
    launch_date_override: string | null;
    blogs_due_per_month: number | null;
    legacy_deliverables: number;
}

export interface ImportUser {
    id: string;
    full_name: string | null;
}

export type ImportFlag = 'MISSING_LAUNCH' | 'MISSING_COUNT' | 'CONFLICT' | 'UNMATCHED' | 'AMBIGUOUS' | 'NOT_IN_APP'
    | 'OVERLAP_LEGACY' | 'SKIPPED_NOT_ALLOWLISTED' | 'PILOT_IMPORT_BLOCKED';

export interface SeedPiece {
    contractMonthStart: string;
    title: string;
    contentType: ContentType;
    assigneeId: string | null;
    dueOn: string | null;
    notes: string | null;
    stage: Stage;
    origin: 'import';
    sourceLabel: string;
    importSourceRow: number;
    importRaw: Record<string, string>;
}

export interface SeedEvent {
    importSourceRow: number;
    source: 'import';
    kind: 'import_seed';
    toStage: Stage;
    datesVerified: false;
    occurredOn: string | null;
}

export interface SeedTerm {
    piecesPerMonth: number;
    effectiveFrom: string;
    allowedTypes: ContentType[];
}

export interface SeedSettings {
    publisher: 'team';
    publisherAssigneeId: string;
    paceFrom: null;
}

export interface ClientReport {
    client: ImportClient | null;
    sheetNames: string[];
    overviewName: string | null;
    launch: { app: string | null; overview: string | null; overviewDate: string | null };
    monthly: { app: number | null; overview: string | null; overviewCount: number | null; overviewDeliverables: string | null };
    match: 'alias' | 'slug' | 'name' | 'UNMATCHED' | 'AMBIGUOUS' | 'NOT_IN_APP' | null;
    flags: ImportFlag[];
    notes: string[];
    rowsFound: number;
    rowsMatched: number;
    rowsImportable: number;
    rowsSkippedNotAllowlisted: number;
    noMonthRows: number;
    placeholderRows: number;
    numericManagers: number;
    unknownManagers: Record<string, number>;
    stageCounts: Partial<Record<Stage, number>>;
    monthsWithMoreRows: { start: string; rows: number; owed: number }[];
    monthsWithFewerRows: { start: string; rows: number; owed: number }[];
    alreadyApplied: boolean;
    pieces: SeedPiece[];
    events: SeedEvent[];
    term: SeedTerm | null;
    settings: SeedSettings | null;
    piecesTowardPace: 0;
}

export interface ImportBatch {
    client: ImportClient;
    snapshotSha256: string;
    report: ClientReport;
    pieces: SeedPiece[];
    events: SeedEvent[];
    term: SeedTerm | null;
    settings: SeedSettings | null;
}

export interface ImportWriter {
    /** Must commit all rows for one client, or throw and commit none. False means already applied. */
    applyClient(batch: ImportBatch): Promise<boolean>;
}
