import type { SupabaseClient } from '@supabase/supabase-js';
import { readPages } from '../deliverables-timeline/paged-read';
import { deliverablesPlanEnabled } from './flag';
import { filterPastOpenPieces, monthPeriodKey, quarterPeriodKey, type DeliverablePlanPiece, type ShippingProof } from './tracking';

interface PieceRow {
    id: string;
    organization_id: string;
    client_id: string;
    commitment_id: string;
    plan_line_id: string | null;
    period_key: string;
    slot_index: number;
    contract_month_start: string;
    title: string;
    content_type: DeliverablePlanPiece['contentType'];
    stage: DeliverablePlanPiece['stage'];
    assignee_id: string | null;
    due_on: string | null;
    notes: string | null;
    linked_task_id: string | null;
    proof_url: string | null;
    proof_note: string | null;
    shipped_at: string | null;
    shipped_by: string | null;
}

function rowToPiece(row: PieceRow): DeliverablePlanPiece {
    return {
        id: row.id, organizationId: row.organization_id, clientId: row.client_id, commitmentId: row.commitment_id,
        planLineId: row.plan_line_id, periodKey: row.period_key, slotIndex: row.slot_index,
        contractMonthStart: row.contract_month_start, title: row.title, contentType: row.content_type,
        stage: row.stage, assigneeId: row.assignee_id, dueOn: row.due_on, notes: row.notes,
        linkedTaskId: row.linked_task_id, proofUrl: row.proof_url, proofNote: row.proof_note,
        shippedAt: row.shipped_at, shippedBy: row.shipped_by,
    };
}

function planPieces<Columns extends string>(supabase: SupabaseClient, columns: Columns) {
    return supabase.from('deliverable_pieces').select(columns)
        .eq('origin', 'app').not('commitment_id', 'is', null)
        .not('slot_index', 'is', null);
}

export async function readDeliverablesPlanPieces(
    supabase: SupabaseClient, clientId: string, periodKeys: readonly string[],
): Promise<DeliverablePlanPiece[]> {
    if (!deliverablesPlanEnabled() || !periodKeys.length) return [];
    const rows = await readPages<PieceRow>((from, to) => planPieces(supabase, '*')
        .eq('client_id', clientId).in('period_key', periodKeys)
        .order('period_key').order('commitment_id').order('slot_index').range(from, to));
    return rows.map(rowToPiece);
}

export async function readPastOpenDeliverablesPlanPieces(
    supabase: SupabaseClient, clientId: string, referenceDate: string | Date,
): Promise<DeliverablePlanPiece[]> {
    if (!deliverablesPlanEnabled()) return [];
    const month = monthPeriodKey(referenceDate);
    const quarter = quarterPeriodKey(referenceDate);
    // Compare each stored key with its own cadence, independent of the current commitment.
    const rows = await readPages<PieceRow>((from, to) => planPieces(supabase, '*')
        .eq('client_id', clientId).not('stage', 'in', '(published,waived)').neq('period_key', 'one_time')
        .or(`and(period_key.not.like.____-Q_,period_key.lt.${month}),and(period_key.like.____-Q_,period_key.lt.${quarter})`)
        .order('period_key').order('commitment_id').order('slot_index').range(from, to));
    return filterPastOpenPieces(rows.map(rowToPiece), referenceDate);
}

export async function findUnshippedPieceForTask(
    supabase: SupabaseClient, taskId: string,
): Promise<DeliverablePlanPiece | null> {
    if (!deliverablesPlanEnabled()) return null;
    // Task links can outlive the plan when a client switches back to Monthly or Custom.
    const { data, error } = await planPieces(supabase, '*,clients!inner(id)')
        .eq('clients.setup_scope->>mode', 'deliverables').eq('clients.status', 'active')
        .eq('linked_task_id', taskId).not('period_key', 'is', null).neq('stage', 'published')
        .order('due_on', { nullsFirst: false }).order('id').limit(1).maybeSingle<PieceRow>();
    if (error) throw new Error(error.message);
    return data ? rowToPiece(data) : null;
}

function requireTracking() {
    if (!deliverablesPlanEnabled()) throw new Error('Deliverables plan tracking is disabled.');
}

export async function ensureDeliverablesPlanPieces(
    supabase: SupabaseClient, clientId: string, referenceDate = new Date().toISOString().slice(0, 10),
): Promise<DeliverablePlanPiece[]> {
    requireTracking();
    const keys = [monthPeriodKey(referenceDate), quarterPeriodKey(referenceDate), 'one_time'];
    // Large plans can exceed the API row limit. Page the read without repeating the write.
    const { data, error } = await supabase.rpc('ensure_deliverables_plan_pieces', {
        p_client_id: clientId, p_reference_date: referenceDate,
    }).limit(500);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error('Missing deliverables plan pieces.');
    if (data.length === 500) return readDeliverablesPlanPieces(supabase, clientId, keys);
    return data.map(rowToPiece);
}

async function mutatePiece(supabase: SupabaseClient, rpc: string, params: Record<string, unknown>) {
    requireTracking();
    const { data, error } = await supabase.rpc(rpc, params).single<PieceRow>();
    if (error) throw new Error(error.message);
    return rowToPiece(data);
}

/** Omit a field to keep it. Use null to clear the owner, due date or task. */
export function updateDeliverablePlanPiece(
    supabase: SupabaseClient, pieceId: string,
    patch: { assigneeId?: string | null; dueOn?: string | null; title?: string; notes?: string; linkedTaskId?: string | null },
) {
    return mutatePiece(supabase, 'update_deliverable_plan_piece', {
        p_piece_id: pieceId, p_title: patch.title, p_notes: patch.notes,
        p_assignee_id: patch.assigneeId ?? undefined, p_clear_assignee: patch.assigneeId === null || undefined,
        p_due_on: patch.dueOn ?? undefined, p_clear_due_on: patch.dueOn === null || undefined,
        p_linked_task_id: patch.linkedTaskId ?? undefined, p_clear_linked_task: patch.linkedTaskId === null || undefined,
    });
}

export function markDeliverablePieceShipped(
    supabase: SupabaseClient, pieceId: string, proof: ShippingProof, note?: string,
) {
    return mutatePiece(supabase, 'mark_deliverable_piece_shipped', {
        p_piece_id: pieceId, p_proof_url: proof.proofUrl, p_proof_note: proof.proofNote, p_note: note,
    });
}

export function reopenDeliverablePiece(
    supabase: SupabaseClient, pieceId: string, toStage: 'brief' | 'draft' | 'approved' | 'delivered' = 'draft', note?: string,
) {
    return mutatePiece(supabase, 'reopen_deliverable_piece', { p_piece_id: pieceId, p_to_stage: toStage, p_note: note });
}
