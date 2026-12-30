import assert from 'node:assert/strict';
import test from 'node:test';
import { ALLOWED_ACTIVITY_EVENT_TYPES, isClientVisibleEvent } from '../supabase/client-activity';
import { BLUU_PILOT_CLIENT_ID as clientId } from './feature-flag';
import { handleCatchup, type LedgerData } from './ledger';

const organizationId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const changeLogId = '33333333-3333-4333-8333-333333333333';
const balanceId = '44444444-4444-4444-8444-444444444444';
const change = { clientId, id: changeLogId, dateOfChange: '2026-12-30T00:04:00Z',
    effectiveDate: '2026-07-10', prevSeoHours: 1, newSeoHours: 3, status: 'applied' as const };
const data: LedgerData = {
    client: { engagement_model: 'Campaign', seo_hours: 3 },
    changes: [change], balances: [], adjustments: [],
    timeLogs: [{ date: '2026-08-26', hours: 1.93, status: 'logged', import_status: 'mapped' }],
};
const adjustment = { hoursDelta: -0.25, reason: '  Basecamp only ', adjustmentMonth: '2026-08' };
const open = { id: balanceId, changeLogId, periodStart: '2026-07-10', periodEnd: '2026-11-30',
    openingHours: 12.49, status: 'catching_up', breakdown: [] };
type Deps = NonNullable<Parameters<typeof handleCatchup>[3]>;

async function request(body?: unknown, options: {
    role?: 'owner' | 'admin' | 'member' | 'viewer'; enabled?: boolean; unauthorized?: boolean;
    balance?: string; records?: Partial<LedgerData>; target?: string;
} = {}) {
    const writes: Parameters<Deps['write']>[0][] = [];
    let reads = 0;
    const req = new Request('https://example.com', body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
    const response = await handleCatchup(req, options.target ?? clientId, options.balance, {
        authorize: async () => options.unauthorized ? { ok: false, status: 401, error: 'Unauthorized' }
            : { ok: true, role: options.role ?? 'owner', clientId, organizationId, userId, actorName: 'Owner' },
        today: () => '2026-12-29', enabled: () => options.enabled ?? true,
        load: async () => { reads++; return { ...data, ...options.records }; },
        write: async input => { writes.push(input); return Response.json({ balanceId }); },
    });
    assert.equal(writes.length, response.ok && body !== undefined ? 1 : 0);
    return { status: response.status, result: await response.json(), write: writes[0], reads };
}

test('all endpoints enforce staff, tenant, UUID and pilot gates before reading the ledger', async () => {
    for (const [body, balance] of [[undefined, undefined], [{}, undefined], [adjustment, balanceId]] as const) {
        for (const options of [{ enabled: false }, { unauthorized: true }]) {
            const response = await request(body, { balance, ...options });
            assert.equal(response.status, options.unauthorized ? 401 : 403);
            assert.equal(response.reads, 0);
        }
        if (body !== undefined) {
            const viewerWrite = await request(body, { balance, role: 'viewer' });
            assert.equal(viewerWrite.status, 403);
            assert.equal(viewerWrite.reads, 0);
        }
    }
    for (const role of ['admin', 'member'] as const) assert.equal((await request({}, { role })).status, 403);
    assert.equal((await request({}, { target: 'bad' })).status, 400);
    assert.equal((await request({}, { balance: 'bad' })).status, 400);
    assert.equal((await request({ organizationId: 'other' })).status, 403);
    assert.equal((await request(null)).status, 400);
});

test('viewers can read a catch-up ledger and cannot write one', async () => {
    const read = await request(undefined, { role: 'viewer' });
    assert.equal(read.status, 200);
    assert.equal(read.result.preview.openingHours, 12.49);
    assert.equal((await request({}, { role: 'viewer' })).status, 403);
    assert.equal((await request(adjustment, { role: 'viewer', balance: balanceId, records: { balances: [open] } })).status, 403);
});

test('preview uses the latest applied backdated increase and excludes real campaigns', async () => {
    const changes = [
        { ...change, id: 'cancelled', status: 'cancelled' as const },
        { ...change, id: 'scheduled', status: 'scheduled' as const },
        { ...change, id: 'decrease', newSeoHours: 0 }, { ...change, id: 'open', effectiveDate: '2026-12-01' },
        { ...change, id: 'prior', dateOfChange: '2026-09-01T12:00:00Z' }, change,
    ];
    const { result } = await request(undefined, { role: 'member', records: { changes } });
    assert.equal(result.preview.openingHours, 12.49);
    assert.equal(result.preview.changeLogId, changeLogId);
    assert.equal(result.preview.breakdown.length, 5);
    const records = { client: { ...data.client, campaign_total_hours: 40 } };
    const blocked = await request(undefined, { records });
    assert.equal(blocked.result.eligible, false);
    assert.ok(blocked.result.ineligibleReason);
    assert.equal(blocked.result.preview, null);
    assert.equal((await request({}, { records })).status, 400);
    assert.equal((await request({}, { records: { changes: [] } })).status, 409);
});

test('owner approves server-computed figures and optional credit, with stale/duplicate writes rejected', async () => {
    const { write } = await request({ changeLogId, initialAdjustment: adjustment, approvedBy: 'other' });
    assert.equal(write.staff.userId, userId);
    assert.equal(write.opening?.openingHours, 12.49);
    assert.equal(write.opening?.ruleSnapshot.breakdown.length, 5);
    assert.equal(write.adjustment?.reason, 'Basecamp only');
    assert.equal((await request({})).write.adjustment, null);
    assert.equal((await request({ changeLogId: userId })).status, 409);
    assert.equal((await request({ openingHours: 999 })).status, 409);
    assert.equal((await request({ initialAdjustment: { ...adjustment, reason: '' } })).status, 400);
    assert.equal((await request({}, { records: { balances: [open] } })).status, 409);
});

test('adjustments require a matching open balance, signed cent precision, a reason and valid month', async () => {
    const options = { balance: balanceId, records: { balances: [open] } };
    for (const role of ['member', 'admin', 'owner'] as const) {
        const { write } = await request(adjustment, { ...options, role });
        assert.equal(write.balanceId, balanceId);
        assert.deepEqual(write.adjustment, { ...adjustment, reason: 'Basecamp only' });
    }
    assert.equal((await request({ hoursDelta: 1, reason: 'Correction' }, options)).write.adjustment?.adjustmentMonth, null);
    for (const patch of [{ hoursDelta: 0 }, { hoursDelta: '1' }, { hoursDelta: 0.001 }, { hoursDelta: 1e6 },
        { reason: ' ' }, { reason: 1 }, { adjustmentMonth: '2026-13' }, { adjustmentMonth: '2026-1' }]) {
        assert.equal((await request({ ...adjustment, ...patch }, options)).status, 400);
    }
    assert.equal((await request(adjustment, { ...options, balance: userId })).status, 404);
    assert.equal((await request(adjustment, { ...options, records: { balances: [{ ...open, status: 'closed' }] } })).status, 404);
});

test('GET combines the approved opening, audit and live overages using historical normal hours', async () => {
    const { result } = await request(undefined, { records: {
        balances: [open], adjustments: [{ ...adjustment, id: userId, balanceId, createdAt: '2026-12-01', createdBy: userId }],
        changes: [change, { ...change, id: 'later', effectiveDate: '2026-12-01', newSeoHours: 4 }],
        timeLogs: [{ date: '2026-12-01', status: 'logged', hours: 5 }, { date: '2026-08-26', status: 'logged', hours: 99 }],
    } });
    assert.equal(result.balances[0].remainingHours, 12.24);
    assert.equal(result.balances[0].recoveredOverageHours, 0);
    assert.equal(result.adjustmentsByBalanceId[balanceId].length, 1);
    assert.equal(result.scopeChanges[0].id, changeLogId);
});

test('catch-up activity is server-written and excluded from reports', () => {
    for (const type of ['catchup.created', 'catchup.adjusted'] as const) {
        assert.equal(isClientVisibleEvent(type), false);
        assert.equal(ALLOWED_ACTIVITY_EVENT_TYPES.has(type), false);
    }
    for (const type of ['catchup.plan_set', 'catchup.plan_extended', 'catchup.closed', 'catchup.back_on_track'] as const) {
        assert.equal(isClientVisibleEvent(type), false);
    }
});
