import { isDateString, pacificToday } from '../deliverables-timeline/months';
import type { ContentType, Stage } from '../deliverables-timeline/types';
import type { CommitmentCadence, DeliverableCommitment } from '../types';
import { lineToCommitment, type DeliverableLineType, type DeliverablePlanLine } from './types';

export type DeliverablePeriodKind = CommitmentCadence;
type PieceType = DeliverableLineType | ContentType;
type ReferenceDate = string | Date;
type PlanClientDates = { launchDate?: string | null; onboardingDate?: string | null };
type PlanCommitment = Pick<DeliverableCommitment, 'id' | 'customFields' | 'isActive'> & { startsOn?: string | null };

export interface DeliverablePlanPiece {
    id: string;
    organizationId: string;
    clientId: string;
    commitmentId: string;
    planLineId: string | null;
    periodKey: string;
    slotIndex: number;
    contractMonthStart: string;
    title: string;
    contentType: PieceType;
    stage: Stage;
    assigneeId: string | null;
    dueOn: string | null;
    notes: string | null;
    linkedTaskId: string | null;
    proofUrl: string | null;
    proofNote: string | null;
    shippedAt: string | null;
    shippedBy: string | null;
}

export interface DeliverableLineProgress {
    lineId: string;
    commitmentId: string | null;
    title: string;
    contentType: PieceType;
    periodKey: string;
    cadence: DeliverablePeriodKind;
    promised: number;
    shipped: number;
    remaining: number;
    pieces: DeliverablePlanPiece[];
}

export interface DeliverablesPeriodSummary {
    lines: DeliverableLineProgress[];
    promised: number;
    shipped: number;
    remaining: number;
}

/** Pass a calendar date (YYYY-MM-DD). Date objects are interpreted in UTC. */
function calendarDay(date: ReferenceDate): string {
    const day = typeof date === 'string' ? date : date.toISOString().slice(0, 10);
    if (!isDateString(day)) throw new RangeError('Expected a calendar date (YYYY-MM-DD).');
    return day;
}

export function monthPeriodKey(date: ReferenceDate): string {
    return calendarDay(date).slice(0, 7);
}

export function quarterPeriodKey(date: ReferenceDate): string {
    const month = monthPeriodKey(date);
    return month.slice(0, 4) + '-Q' + Math.ceil(Number(month.slice(5)) / 3);
}

export function periodKeyForCadence(cadence: DeliverablePeriodKind, date: ReferenceDate): string {
    switch (cadence) {
        case 'monthly': return monthPeriodKey(date);
        case 'quarterly': return quarterPeriodKey(date);
        case 'one_time': return 'one_time';
    }
}

function periodStartMonth(key: string): string {
    if (!key.includes('-Q')) return key;
    return key.slice(0, 5) + String(Number(key.slice(6)) * 3 - 2).padStart(2, '0');
}

function anchorDate(client: PlanClientDates, commitment?: { startsOn?: string | null }) {
    return commitment?.startsOn ?? client.launchDate ?? client.onboardingDate;
}

/** The picker spans the earliest active plan period through the current calendar month. */
export function deliverablesPlanMonthBounds(
    client: PlanClientDates,
    commitments: readonly (Omit<PlanCommitment, 'id'> & { cadence: CommitmentCadence })[],
    today: ReferenceDate,
): { minMonth: string; maxMonth: string } {
    const maxMonth = monthPeriodKey(today);
    let minMonth: string | undefined;
    for (const commitment of commitments) {
        if (!commitment.isActive || commitment.customFields?.deliverablesPlan !== true) continue;
        const anchor = anchorDate(client, commitment);
        if (!anchor) continue;
        const start = commitment.cadence === 'quarterly' ? periodStartMonth(quarterPeriodKey(anchor)) : monthPeriodKey(anchor);
        if (!minMonth || start < minMonth) minMonth = start;
    }
    minMonth ??= monthPeriodKey(anchorDate(client) ?? today);
    return { minMonth: minMonth < maxMonth ? minMonth : maxMonth, maxMonth };
}

function inPeriodBounds(cadence: CommitmentCadence, reference: ReferenceDate, anchor: string | null | undefined, today: string) {
    if (cadence === 'one_time' && anchor && today < anchor) return false;
    const key = cadence === 'quarterly' ? quarterPeriodKey : monthPeriodKey;
    const period = key(reference);
    return (!anchor || period >= key(anchor)) && period <= key(today);
}

/** Order monthly and quarterly carryover by calendar start, even after a cadence edit. */
export function filterPastOpenPieces(
    pieces: readonly DeliverablePlanPiece[], referenceDate: ReferenceDate,
): DeliverablePlanPiece[] {
    const month = monthPeriodKey(referenceDate);
    const quarter = quarterPeriodKey(referenceDate);
    return pieces.filter(({ commitmentId, stage, periodKey }) => {
        if (!commitmentId || stage === 'published' || stage === 'waived') return false;
        if (/^\d{4}-Q[1-4]$/.test(periodKey)) return periodKey < quarter;
        return isDateString(periodKey + '-01') && periodKey < month;
    }).sort((a, b) => periodStartMonth(a.periodKey).localeCompare(periodStartMonth(b.periodKey))
        || a.commitmentId.localeCompare(b.commitmentId) || a.slotIndex - b.slotIndex);
}

const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function formatPeriodLabel(periodKey: string): string {
    if (periodKey === 'one_time') return 'One-time';
    if (/^\d{4}-Q[1-4]$/.test(periodKey)) return periodKey.slice(5) + ' ' + periodKey.slice(0, 4);
    return isDateString(periodKey + '-01') ? monthLabel.format(new Date(periodKey + '-01')) : periodKey;
}

const urlRequired = new Set<PieceType>([
    'articles', 'page_improvements', 'blog', 'service_page', 'product_page', 'about_page', 'faq', 'seo_optimization',
]);

/** Unshipped work is overdue only when its due date is before today's Pacific date. */
export function pieceIsOverdue(
    piece: Pick<DeliverablePlanPiece, 'stage' | 'dueOn'>,
    today = pacificToday(),
): boolean {
    if (piece.stage === 'published' || piece.stage === 'waived') return false;
    const due = piece.dueOn?.slice(0, 10);
    return !!due && isDateString(due) && due < today;
}

export function requiresLiveUrl(type: PieceType): boolean {
    return urlRequired.has(type);
}

export interface ShippingProof {
    proofUrl?: string | null;
    proofNote?: string | null;
}

// Postgres btrim(text) removes ordinary spaces. char_length counts code points.
function trimProof(value?: string | null): string | null {
    return value?.replace(/^ +| +$/g, '') || null;
}

export function validateShippingProof(type: PieceType, proof: ShippingProof):
    | { ok: true; proofUrl: string | null; proofNote: string | null }
    | { ok: false; error: string } {
    const proofUrl = trimProof(proof.proofUrl);
    const proofNote = trimProof(proof.proofNote);
    if (!proofUrl || !/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(proofUrl)) {
        if (requiresLiveUrl(type)) return { ok: false, error: 'Enter a live HTTP or HTTPS URL.' };
        if (!proofNote || [...proofNote].length < 3) {
            return { ok: false, error: 'Enter an HTTP or HTTPS URL or a note of at least 3 characters.' };
        }
    }
    return { ok: true, proofUrl, proofNote };
}

/** Current scope defines promises. Historical publications never create new obligations. */
export function buildDeliverablesPeriodSummary(
    lines: readonly DeliverablePlanLine[], commitments: readonly PlanCommitment[],
    pieces: readonly DeliverablePlanPiece[], referenceDate: ReferenceDate,
    options: { client?: PlanClientDates; today?: ReferenceDate } = {},
): DeliverablesPeriodSummary {
    const today = calendarDay(options.today ?? new Date());
    const periods = new Map<string, DeliverablePeriodKind>([
        [monthPeriodKey(referenceDate), 'monthly'], [quarterPeriodKey(referenceDate), 'quarterly'], ['one_time', 'one_time'],
    ]);
    const byLine = new Map<string, PlanCommitment>();
    const lineIds = new Map<string, string>();
    for (const commitment of commitments) {
        const fields = commitment.customFields;
        if (fields?.deliverablesPlan !== true || typeof fields.lineId !== 'string') continue;
        byLine.set(fields.lineId, commitment);
        lineIds.set(commitment.id, fields.lineId);
    }

    const progress = new Map<string, DeliverableLineProgress>();
    for (const line of lines) {
        const commitment = byLine.get(line.id);
        if (commitment && !commitment.isActive) continue;
        if (!inPeriodBounds(line.cadence, referenceDate, anchorDate(options.client ?? {}, commitment), today)) continue;
        const periodKey = periodKeyForCadence(line.cadence, referenceDate);
        progress.set(periodKey + ':' + line.id, {
            lineId: line.id, commitmentId: commitment?.id ?? null, title: lineToCommitment(line).title,
            contentType: line.type, periodKey, cadence: line.cadence,
            promised: line.quantity, shipped: 0, remaining: line.quantity, pieces: [],
        });
    }

    for (const piece of pieces) {
        const cadence = periods.get(piece.periodKey);
        if (!cadence) continue;
        const lineId = piece.planLineId ?? lineIds.get(piece.commitmentId) ?? piece.commitmentId;
        const key = piece.periodKey + ':' + lineId;
        let row = progress.get(key);
        if (!row) {
            // Removed lines and earlier cadences only contribute shipped history.
            if (piece.stage !== 'published') continue;
            row = {
                lineId, commitmentId: piece.commitmentId, title: piece.title, contentType: piece.contentType,
                periodKey: piece.periodKey, cadence, promised: 0, shipped: 0, remaining: 0, pieces: [],
            };
            progress.set(key, row);
        }
        if (piece.stage === 'published') row.shipped++;
        else if (piece.slotIndex > row.promised) continue;
        row.pieces.push(piece);
    }

    const summary: DeliverablesPeriodSummary = { lines: [...progress.values()], promised: 0, shipped: 0, remaining: 0 };
    for (const row of summary.lines) {
        row.remaining = Math.max(0, row.promised - row.shipped);
        row.pieces.sort((a, b) => a.slotIndex - b.slotIndex);
        // A shipped higher slot can satisfy a reduced quantity before slot 1 ships.
        let openSlots = row.remaining;
        row.pieces = row.pieces.filter(piece => piece.stage === 'published' || openSlots-- > 0);
        summary.promised += row.promised;
        summary.shipped += row.shipped;
        summary.remaining += row.remaining;
    }
    return summary;
}
