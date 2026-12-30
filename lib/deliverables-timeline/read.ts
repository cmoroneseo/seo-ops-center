import { createUserSupabaseClient } from '@/lib/supabase/server';
import { contractMonth, currentMonth, launchAnchor, pacificToday } from './months';
import { readPages } from './paged-read';
import { hasContentDeliverables } from './tab-rule';
import { piecesOwed, type ContentTerm } from './terms';
import type { ContentType, Stage, Timeline, TimelinePiece } from './types';

interface TermRow {
    effective_from: string;
    pieces_per_month: number;
    superseded_at: string | null;
}

interface PieceRow {
    id: string;
    contract_month_start: string;
    title: string;
    content_type: ContentType;
    stage: Stage;
    origin: TimelinePiece['origin'];
    source_label: string | null;
    imported_date_raw: string | null;
}

interface EventRow {
    piece_id: string;
    kind: string;
    source: string;
    dates_verified: boolean;
    occurred_on: string | null;
}

interface SettingsRow {
    publisher: 'team' | 'client' | null;
    publisher_assignee_id: string | null;
    pace_from: string | null;
}

function rowToTerm(row: TermRow): ContentTerm {
    return { effectiveFrom: row.effective_from, piecesPerMonth: row.pieces_per_month, supersededAt: row.superseded_at };
}

function rowToSettings(row: SettingsRow): NonNullable<Timeline['settings']> {
    return { publisher: row.publisher, publisherAssigneeId: row.publisher_assignee_id, paceFrom: row.pace_from };
}

function rowToPiece(row: PieceRow, event?: EventRow): TimelinePiece {
    return {
        id: row.id, contractMonthStart: row.contract_month_start, title: row.title, contentType: row.content_type,
        stage: row.stage, origin: row.origin, sourceLabel: row.source_label,
        importedDate: event?.occurred_on ? row.imported_date_raw?.trim() || event.occurred_on : null,
    };
}

export async function readDeliverablesTimeline(clientId: string, organizationId: string): Promise<Timeline | null> {
    const supabase = await createUserSupabaseClient();
    const { data: client, error } = await supabase.from('clients')
        .select('launch_date, launch_date_override')
        .eq('id', clientId).eq('organization_id', organizationId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!client) return null;

    const [termRows, pieceRows, eventRows, settingsResult] = await Promise.all([
        readPages<TermRow>((from, to) => supabase.from('client_content_terms')
            .select('effective_from, pieces_per_month, superseded_at')
            .eq('organization_id', organizationId).eq('client_id', clientId)
            .order('id').range(from, to)),
        readPages<PieceRow>(async (from, to) => {
            const page = () => supabase.from('deliverable_pieces')
                .select('id, contract_month_start, title, content_type, stage, origin, source_label, imported_date_raw:import_raw->>col_I')
                .eq('organization_id', organizationId).eq('client_id', clientId)
                .order('contract_month_start').order('import_source_row', { nullsFirst: false }).order('created_at').order('id').range(from, to);
            // Exclude plan slots even after switching back. Before 193 the original query is sufficient.
            const result = await page().is('period_key', null);
            if (result.error?.code === '42703' && result.error.message.includes('period_key')) return page();
            return result;
        }),
        readPages<EventRow>((from, to) => supabase.from('deliverable_stage_events')
            .select('piece_id, kind, source, dates_verified, occurred_on')
            .eq('organization_id', organizationId).eq('client_id', clientId)
            .order('recorded_at').order('id').range(from, to)),
        supabase.from('client_deliverable_settings')
            .select('publisher, publisher_assignee_id, pace_from')
            .eq('organization_id', organizationId).eq('client_id', clientId).maybeSingle(),
    ]);
    if (settingsResult.error) throw new Error(settingsResult.error.message);

    const terms = termRows.map(rowToTerm);
    if (!hasContentDeliverables(terms, pieceRows)) return null;
    const launch = launchAnchor(client);
    const today = pacificToday();
    const last = launch ? currentMonth(launch, today) : null;
    const importedEvents = new Map(eventRows.filter(event =>
        event.source === 'import' && event.kind === 'import_seed' && !event.dates_verified,
    ).map(event => [event.piece_id, event]));
    const piecesByMonth = new Map<string, TimelinePiece[]>();
    for (const row of pieceRows) {
        const month = piecesByMonth.get(row.contract_month_start) ?? [];
        month.push(rowToPiece(row, importedEvents.get(row.id)));
        piecesByMonth.set(row.contract_month_start, month);
    }
    const months = launch && last ? Array.from({ length: last.number }, (_, index) => {
        const month = contractMonth(launch, index + 1);
        return { ...month, owed: piecesOwed(terms, month.start), pieces: piecesByMonth.get(month.start) ?? [] };
    }) : [];
    const firstTermFrom = terms.filter(term => term.supersededAt === null).map(term => term.effectiveFrom).sort()[0] ?? null;
    return {
        launch, today, firstTermFrom, hasPieces: pieceRows.length > 0, months, terms,
        settings: settingsResult.data ? rowToSettings(settingsResult.data) : null,
    };
}
