import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildDeliverablesPeriodSummary, deliverablesPlanMonthBounds, filterPastOpenPieces, formatPeriodLabel,
    monthPeriodKey, periodKeyForCadence, pieceIsOverdue, quarterPeriodKey, requiresLiveUrl, validateShippingProof, type DeliverablePlanPiece,
} from './tracking';
import { pacificToday } from '../deliverables-timeline/months';
import type { DeliverablePlanLine } from './types';

test('calendar keys and labels cross quarter and year boundaries without timezone drift', () => {
    assert.equal(monthPeriodKey('2028-02-29'), '2028-02');
    assert.equal(quarterPeriodKey('2028-03-31'), '2028-Q1');
    assert.equal(quarterPeriodKey(new Date('2028-04-01T00:00:00Z')), '2028-Q2');
    assert.equal(periodKeyForCadence('quarterly', '2028-12-31'), '2028-Q4');
    assert.equal(periodKeyForCadence('monthly', '2029-01-01'), '2029-01');
    assert.equal(periodKeyForCadence('one_time', '2029-01-01'), 'one_time');
    assert.equal(formatPeriodLabel('2028-02'), 'February 2028');
    assert.equal(formatPeriodLabel('2028-Q1'), 'Q1 2028');
    assert.equal(formatPeriodLabel('one_time'), 'One-time');
});

test('content proof requires an HTTP(S) URL even with a note', () => {
    for (const type of ['articles', 'page_improvements', 'blog', 'service_page', 'product_page', 'about_page', 'faq', 'seo_optimization'] as const) {
        assert.equal(requiresLiveUrl(type), true);
        for (const proofUrl of [null, 'ftp://example.org', 'https:///path', 'http://.bad', 'https://x y', 'not-a-url']) {
            assert.equal(validateShippingProof(type, { proofUrl, proofNote: 'Done' }).ok, false);
        }
        assert.deepEqual(validateShippingProof(type, { proofUrl: ' HTTPS://example.org/page?x=1 ', proofNote: '  ' }),
            { ok: true, proofUrl: 'HTTPS://example.org/page?x=1', proofNote: null });
    }
});

test('non-content proof accepts a URL or three Unicode characters after trimming', () => {
    for (const type of ['reviews', 'gbp_upkeep', 'technical_checks', 'other'] as const) {
        assert.equal(requiresLiveUrl(type), false);
        assert.equal(validateShippingProof(type, {}).ok, false);
        assert.equal(validateShippingProof(type, { proofUrl: 'bad', proofNote: ' 😃x ' }).ok, false);
        assert.deepEqual(validateShippingProof(type, { proofNote: '  Done  ' }), { ok: true, proofNote: 'Done', proofUrl: null });
        assert.equal(validateShippingProof(type, { proofUrl: 'http://example.org' }).ok, true);
    }
});

const lines: DeliverablePlanLine[] = [
    { id: 'a', type: 'articles', quantity: 2, cadence: 'monthly' },
    { id: 'q', type: 'technical_checks', quantity: 1, cadence: 'quarterly' },
    { id: 'g', type: 'gbp_upkeep', quantity: 1, cadence: 'one_time' },
];
const commitments = lines.map(line => ({
    id: 'c-' + line.id, isActive: true, customFields: { deliverablesPlan: true, lineId: line.id },
}));
const date = '2028-02-29';
function piece(line: number, periodKey: string, slotIndex: number, shipped: boolean): DeliverablePlanPiece {
    const { id, type } = lines[line];
    return {
        id: [id, periodKey, slotIndex].join('-'), clientId: 'client', organizationId: 'org',
        commitmentId: 'c-' + id, planLineId: id, title: id, contentType: type, periodKey, slotIndex,
        stage: shipped ? 'published' : 'brief', contractMonthStart: '2028-02-01',
        dueOn: null, assigneeId: null, notes: null, linkedTaskId: null, proofUrl: null, proofNote: null,
        shippedAt: shipped ? date : null, shippedBy: shipped ? 'actor' : null,
    };
}

test('picker bounds use active plan anchors, including the first month of a starting quarter', () => {
    const client = { launchDate: '2026-07-31', onboardingDate: '2026-04-20' };
    const monthly = { ...commitments[0], cadence: 'monthly' as const, startsOn: '2027-12-31' };
    const quarterly = { ...commitments[1], cadence: 'quarterly' as const, startsOn: '2027-08-14' };
    assert.deepEqual(deliverablesPlanMonthBounds(client, [
        monthly, quarterly, { ...monthly, startsOn: '2024-01-01', isActive: false },
        { ...monthly, startsOn: '2025-01-01', customFields: {} },
    ], date), { minMonth: '2027-07', maxMonth: '2028-02' });
    assert.equal(deliverablesPlanMonthBounds(client, [monthly], date).minMonth, '2027-12');
    assert.equal(deliverablesPlanMonthBounds(client, [{ ...monthly, startsOn: null }], date).minMonth, '2026-07');
    assert.equal(deliverablesPlanMonthBounds({ onboardingDate: client.onboardingDate }, [], date).minMonth, '2026-04');
    assert.deepEqual(deliverablesPlanMonthBounds({}, [{ ...monthly, startsOn: '2030-01-01' }], date),
        { minMonth: '2028-02', maxMonth: '2028-02' });
});

test('summary bounds promises by cadence, with a day-level start for one-time work', () => {
    const dated = commitments.map(c => ({ ...c, startsOn: '2028-05-25' }));
    const summary = (reference: string, today = '2028-05-24') =>
        buildDeliverablesPeriodSummary(lines, dated, [], reference, { today });
    assert.equal(summary('2028-03-31').promised, 0);
    assert.equal(summary('2028-04-01').promised, 1);
    assert.equal(summary('2028-05-01').promised, 3);
    assert.equal(summary('2028-05-01', '2028-05-25').promised, 4);
    assert.equal(summary('2028-06-01', '2028-05-25').promised, 1);
    assert.equal(summary('2028-07-01').promised, 0);
    assert.equal(buildDeliverablesPeriodSummary(lines, commitments, [], date, {
        today: date, client: { launchDate: '2028-04-15' },
    }).promised, 0);
});

test('past open pieces compare like cadences, exclude closed and one-time work, and sort oldest first', () => {
    const january = piece(0, '2028-01', 1, false);
    const q4 = piece(1, '2027-Q4', 1, false);
    const december = piece(0, '2027-12', 1, false);
    const pieces = [january, december, q4, piece(0, '2028-02', 1, false), piece(1, '2028-Q1', 1, false),
        piece(1, '2028-Q2', 1, false), piece(0, '2028-03', 1, false), piece(2, 'one_time', 1, false),
        piece(0, '2027-10', 1, true), { ...q4, stage: 'waived' as const }, { ...january, commitmentId: '' },
        piece(1, '2027-Q0', 1, false), piece(0, '2027-13', 1, false)];
    assert.deepEqual(filterPastOpenPieces(pieces, date), [q4, december, january]);
    assert.equal(pieces[0], january);
    assert.deepEqual(filterPastOpenPieces(pieces, '2028-01-01'), [q4, december]);
    assert.deepEqual(filterPastOpenPieces([piece(1, '2028-Q1', 1, false)], '2028-04-01').map(p => p.periodKey), ['2028-Q1']);
});

test('summary uses configured promises before generation and limits shipments to the selected periods', () => {
    const pieces = [piece(0, '2028-01', 1, true), piece(0, '2028-02', 1, true), piece(0, '2028-02', 2, false),
        piece(1, '2028-Q1', 1, true), piece(1, '2028-Q2', 1, true), piece(2, 'one_time', 1, true)];
    const result = buildDeliverablesPeriodSummary(lines, commitments, pieces, date, { today: date });
    assert.equal(result.promised, 4);
    assert.equal(result.shipped, 3);
    assert.equal(result.remaining, 1);
    assert.deepEqual(result.lines.map(row => [row.lineId, row.periodKey, row.promised, row.shipped, row.pieces.length]),
        [['a', '2028-02', 2, 1, 2], ['q', '2028-Q1', 1, 1, 1], ['g', 'one_time', 1, 1, 1]]);
    assert.equal(buildDeliverablesPeriodSummary(lines, commitments, [], date, { today: date }).promised, 4);
});

test('decreases and deactivation keep shipments without letting surplus offset unrelated work', () => {
    const pieces = [piece(0, '2028-02', 1, true), piece(0, '2028-02', 2, true), piece(0, '2028-02', 3, false),
        piece(1, '2028-Q1', 1, true), piece(2, 'one_time', 1, false)];
    const next = [{ ...lines[0], quantity: 1 }, lines[2]];
    const result = buildDeliverablesPeriodSummary(next, commitments.map(c => ({ ...c, isActive: c.id !== 'c-q' })), pieces, date, { today: date });
    assert.deepEqual(result.lines.map(row => [row.lineId, row.promised, row.shipped, row.pieces.length]),
        [['a', 1, 2, 2], ['g', 1, 0, 1], ['q', 0, 1, 1]]);
    assert.equal(result.promised, 2);
    assert.equal(result.shipped, 3);
    assert.equal(result.remaining, 1);
    const inactive = buildDeliverablesPeriodSummary(lines, commitments.map(c => ({ ...c, isActive: false })), pieces, date, { today: date });
    assert.equal(inactive.promised, 0);
    assert.equal(inactive.shipped, 3);
    assert.equal(buildDeliverablesPeriodSummary([], [], pieces, date, { today: date }).shipped, 3);
});

test('a cadence edit preserves the old shipment separately from the new promise', () => {
    const result = buildDeliverablesPeriodSummary([{ ...lines[0], cadence: 'quarterly' }], commitments,
        [piece(0, '2028-02', 1, true), piece(0, '2028-Q1', 1, false)], date, { today: date });
    assert.deepEqual(result.lines.map(row => [row.periodKey, row.promised, row.shipped]),
        [['2028-Q1', 2, 0], ['2028-02', 0, 1]]);
    assert.equal(result.remaining, 2);
});

test('tracking helpers gate requests, map pieces and distinguish omitted fields from cleared fields', async t => {
    const { createClient } = await import('@supabase/supabase-js');
    const tracking = await import('./tracking-db');
    const previous = process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED;
    t.after(() => {
        if (previous === undefined) delete process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED;
        else process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = previous;
    });
    const calls: { url: URL; body: unknown }[] = [];
    const row = { id: 'piece', origin: 'app', commitment_id: 'commitment', period_key: '2028-02', slot_index: 1,
        content_type: 'articles', plan_line_id: 'a', linked_task_id: 'task', stage: 'brief' };
    const db = createClient('https://example.test', 'test', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: async (input, init) => {
            const url = new URL(String(input));
            calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
            return Response.json(url.pathname.endsWith('/deliverable_pieces') || url.pathname.endsWith('/ensure_deliverables_plan_pieces')
                ? [row] : row);
        } },
    });
    delete process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED;
    assert.deepEqual(await tracking.readDeliverablesPlanPieces(db, 'client', ['2028-02']), []);
    assert.equal(await tracking.findUnshippedPieceForTask(db, 'task'), null);
    assert.deepEqual(await tracking.readPastOpenDeliverablesPlanPieces(db, 'client', date), []);
    await assert.rejects(tracking.ensureDeliverablesPlanPieces(db, 'client', date), /disabled/);
    await assert.rejects(tracking.markDeliverablePieceShipped(db, 'piece', {}), /disabled/);
    await assert.rejects(tracking.updateDeliverablePlanPiece(db, 'piece', {}), /disabled/);
    await assert.rejects(tracking.reopenDeliverablePiece(db, 'piece'), /disabled/);
    assert.equal(calls.length, 0);

    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = 'true';
    const [result] = await tracking.ensureDeliverablesPlanPieces(db, 'client', date);
    assert.equal(result.planLineId, 'a');
    assert.equal(result.slotIndex, 1);
    assert.deepEqual(calls[0].body, { p_client_id: 'client', p_reference_date: date });
    assert.deepEqual(await tracking.readDeliverablesPlanPieces(db, 'client', ['2028-02']), [result]);
    assert.equal(calls[1].url.searchParams.get('client_id'), 'eq.client');
    assert.equal(calls[1].url.searchParams.get('period_key'), 'in.(2028-02)');
    assert.deepEqual(await tracking.findUnshippedPieceForTask(db, 'task'), result);
    assert.equal(calls[2].url.searchParams.get('linked_task_id'), 'eq.task');
    assert.equal(calls[2].url.searchParams.get('stage'), 'neq.published');
    await tracking.updateDeliverablePlanPiece(db, 'piece', { linkedTaskId: null, assigneeId: 'actor' });
    assert.deepEqual(calls[3].body, { p_piece_id: 'piece', p_assignee_id: 'actor', p_clear_linked_task: true });
    await tracking.markDeliverablePieceShipped(db, 'piece', { proofNote: 'Done' });
    assert.deepEqual(calls[4].body, { p_piece_id: 'piece', p_proof_note: 'Done' });
    await tracking.reopenDeliverablePiece(db, 'piece', 'approved', 'Recheck');
    assert.deepEqual(calls[5].body, { p_piece_id: 'piece', p_to_stage: 'approved', p_note: 'Recheck' });
    assert.deepEqual(await tracking.readPastOpenDeliverablesPlanPieces(db, 'client', '2028-04-01'), [result]);
    const params = calls[6].url.searchParams;
    assert.equal(params.get('client_id'), 'eq.client');
    assert.equal(params.get('commitment_id'), 'not.is.null');
    assert.equal(params.get('stage'), 'not.in.(published,waived)');
    assert.equal(params.get('period_key'), 'neq.one_time');
    assert.match(params.get('or')!, /period_key.lt.2028-04/);
    assert.match(params.get('or')!, /period_key.lt.2028-Q2/);
});

test('an unshipped item is overdue only before the Pacific calendar day', () => {
    const open = { stage: 'brief' as const, dueOn: '2026-12-29' };
    assert.equal(pacificToday(new Date('2026-12-30T07:59:59Z')), '2026-12-29');
    assert.equal(pieceIsOverdue(open, pacificToday(new Date('2026-12-30T07:59:59Z'))), false);
    assert.equal(pacificToday(new Date('2026-12-30T08:00:00Z')), '2026-12-30');
    assert.equal(pieceIsOverdue(open, pacificToday(new Date('2026-12-30T08:00:00Z'))), true);
    assert.equal(pieceIsOverdue({ stage: 'draft', dueOn: '2026-12-30' }, '2026-12-30'), false);
    assert.equal(pieceIsOverdue({ stage: 'published', dueOn: '2026-12-01' }, '2026-12-30'), false);
    assert.equal(pieceIsOverdue({ stage: 'brief', dueOn: null }, '2026-12-30'), false);
});

test('a shipped higher slot fills a reduced promise even if the first slot is still open', () => {
    const result = buildDeliverablesPeriodSummary([{ ...lines[0], quantity: 1 }], commitments,
        [piece(0, '2028-02', 1, false), piece(0, '2028-02', 2, true)], date, { today: date });
    assert.equal(result.remaining, 0);
    assert.deepEqual(result.lines[0].pieces.map(p => p.slotIndex), [2]);
});
