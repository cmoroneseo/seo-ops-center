import assert from 'node:assert/strict';
import test from 'node:test';
import { seoHoursFromChangeLog, type ClientChangeLogEntry } from '../supabase/change-log';
import { ALLOWED_ACTIVITY_EVENT_TYPES, isClientVisibleEvent } from '../supabase/client-activity';
import { getTodayPT, isBackdatedEffectiveDate, isValidHttpUrl, isValidIsoDate } from './dates';
import { BLUU_PILOT_CLIENT_ID, isSeoCatchupEnabled, isSeoCatchupEnabledForClient } from './feature-flag';
import { handleScopeChange } from './scope-change';

const clientId = BLUU_PILOT_CLIENT_ID;
const organizationId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const entryId = '33333333-3333-4333-8333-333333333333';
const today = '2026-07-01';
const hours = { oldSeoHours: 8, newSeoHours: 10 };

test('the Pacific business day rolls over at midnight in both standard and daylight time', () => {
    assert.equal(getTodayPT(new Date('2026-01-01T07:59:59Z')), '2025-12-31');
    assert.equal(getTodayPT(new Date('2026-01-01T08:00:00Z')), '2026-01-01');
    assert.equal(getTodayPT(new Date('2026-07-01T06:59:59Z')), '2026-06-30');
    assert.equal(getTodayPT(new Date('2026-07-01T07:00:00Z')), today);
    assert.equal(isBackdatedEffectiveDate('2026-06-30', today), true);
    assert.equal(isBackdatedEffectiveDate(today, today), false);
    assert.equal(isBackdatedEffectiveDate('2026-07-02', today), false);
});

test('effective dates require a real, zero-padded calendar day', () => {
    assert.ok(isValidIsoDate('2024-02-29'));
    for (const date of ['2025-02-29', '2026-04-31', '0000-01-01', '2026-7-1', '2026-07-01T00:00Z', '', null, 1]) {
        assert.equal(isValidIsoDate(date), false, String(date));
    }
});

test('approval links require an absolute HTTP(S) URL with a host', () => {
    assert.ok(isValidHttpUrl('http://example.com'));
    assert.ok(isValidHttpUrl('HTTPS://example.com/doc?id=1#approval'));
    for (const url of ['javascript:alert(1)', 'data:text/plain,ok', '/doc', '//example.com', 'https://',
        'https:///doc', 'https://bad host', 'https://example.com\\doc', 'https://example.com:bad', null]) {
        assert.equal(isValidHttpUrl(url), false, String(url));
    }
});

test('catchup defaults off and the public flag takes priority over its server fallback', () => {
    assert.equal(isSeoCatchupEnabled({}), false);
    assert.equal(isSeoCatchupEnabled({ SEO_CATCHUP_ENABLED: '1' }), false);
    assert.equal(isSeoCatchupEnabledForClient(clientId, { SEO_CATCHUP_CLIENT_IDS: clientId }), false);
    assert.equal(isSeoCatchupEnabledForClient(clientId, {
        NEXT_PUBLIC_SEO_CATCHUP_ENABLED: 'false', SEO_CATCHUP_ENABLED: 'true',
    }), false);
});

test('pilot IDs match whole IDs case-insensitively and an empty public list enables all clients', () => {
    const env = { SEO_CATCHUP_ENABLED: 'true', SEO_CATCHUP_CLIENT_IDS: `other, ${clientId.toUpperCase()} ` };
    assert.equal(isSeoCatchupEnabledForClient(clientId, env), true);
    assert.equal(isSeoCatchupEnabledForClient(clientId.slice(1), env), false);
    assert.equal(isSeoCatchupEnabledForClient(clientId, { ...env, NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS: 'other' }), false);
    assert.equal(isSeoCatchupEnabledForClient('another', { ...env, NEXT_PUBLIC_SEO_CATCHUP_CLIENT_IDS: '' }), true);
    assert.equal(isSeoCatchupEnabledForClient('another', { NEXT_PUBLIC_SEO_CATCHUP_ENABLED: 'true' }), true);
});

test('month-end hours follow effective dates, breaking ties by recording time even for legacy rows', () => {
    const rows: ClientChangeLogEntry[] = [
        { clientId, id: 'b', effectiveDate: '2026-06-30', dateOfChange: '2026-07-05T12:00:00Z', prevSeoHours: 8, newSeoHours: 0 },
        { clientId, id: 'c', effectiveDate: '2026-07-01', dateOfChange: '2026-07-01T12:00:00Z', newSeoHours: 12, status: 'applied' },
        { clientId, id: 'a', effectiveDate: '2026-06-30', dateOfChange: '2026-07-05T11:00:00Z', prevSeoHours: 5, newSeoHours: 8 },
    ];
    assert.equal(seoHoursFromChangeLog(rows, '2026-05', 12), 5);
    assert.equal(seoHoursFromChangeLog(rows, '2026-06', 12), 0);
    assert.equal(seoHoursFromChangeLog(rows, '2026-07', 12), 12);
    assert.deepEqual(rows.map(row => row.id), ['b', 'c', 'a']);
});

test('undated, scheduled and cancelled changes cannot affect historical hours or the fallback', () => {
    const base = { clientId, dateOfChange: today, prevSeoHours: 2, newSeoHours: 4 };
    const rows: ClientChangeLogEntry[] = [
        { ...base, id: 'a' },
        { ...base, id: 'b', effectiveDate: today, status: 'scheduled' },
        { ...base, id: 'c', effectiveDate: today, status: 'cancelled' },
    ];
    assert.equal(seoHoursFromChangeLog(rows, '2026-06', 8), 8);
    assert.equal(seoHoursFromChangeLog(rows, '2026-07', 8), 8);
    assert.equal(seoHoursFromChangeLog([], '2026-07', 8), 8);
});

test('retainer audit events stay out of client reports and the browser activity writer', () => {
    for (const type of ['retainer.amended', 'retainer.effective_date_corrected'] as const) {
        assert.equal(isClientVisibleEvent(type), false);
        assert.equal(ALLOWED_ACTIVITY_EVENT_TYPES.has(type), false);
    }
});

type Dependencies = NonNullable<Parameters<typeof handleScopeChange>[3]>;
type Change = Parameters<Dependencies['write']>[0];

async function submit(body: unknown, options: {
    role?: Change['staff']['role'];
    enabled?: boolean;
    correctionId?: string;
    target?: string;
    unauthenticated?: boolean;
} = {}) {
    const { role = 'member', enabled = true, correctionId, target = clientId } = options;
    const request = new Request('https://example.com', {
        method: correctionId === undefined ? 'POST' : 'PATCH',
        body: JSON.stringify(body),
    });
    const writes: Change[] = [];
    const response = await handleScopeChange(request, target, correctionId, {
        authorize: async id => {
            assert.equal(id, clientId);
            if (options.unauthenticated) return { ok: false, status: 401, error: 'Unauthorized' };
            return { ok: true, role, clientId, organizationId, userId, actorName: 'Staff' };
        },
        today: () => today,
        enabled: id => enabled && id === clientId,
        write: async change => {
            writes.push(change);
            return Response.json({ ok: true });
        },
    });
    assert.equal(writes.length, response.ok ? 1 : 0, 'only accepted requests should write once');
    return { status: response.status, change: writes[0] };
}

test('invalid IDs, unauthenticated users, viewers and cross-organization requests cannot write', async () => {
    assert.equal((await submit(hours, { target: 'bad' })).status, 400);
    assert.equal((await submit(hours, { unauthenticated: true })).status, 401);
    assert.equal((await submit(hours, { role: 'viewer' })).status, 403);
    assert.equal((await submit({ ...hours, organizationId: 'other' })).status, 403);
    assert.equal((await submit({ changeLogId: 'bad' })).status, 400);
    assert.equal((await submit({ effectiveDate: today, reason: 'Fix' }, { correctionId: 'bad' })).status, 400);
});

test('disabled clients keep legacy amendments but cannot submit scope fields or corrections', async () => {
    const disabled = { enabled: false };
    const { status, change } = await submit(hours, disabled);
    assert.equal(status, 200);
    assert.equal(change.effectiveDate, null);
    assert.deepEqual(change.metadata, { ...hours, note: null });
    for (const fields of [{ effectiveDate: today }, { approvalUrl: null }, { changeLogId: entryId }, { edit: {} }]) {
        assert.equal((await submit({ ...hours, ...fields }, disabled)).status, 403);
    }
    assert.equal((await submit({ reason: 'Fix', effectiveDate: today }, { ...disabled, correctionId: entryId })).status, 403);
});

test('notes and blog-only amendments do not attach to an unrelated SEO change', async () => {
    for (const body of [{ note: 'Reviewed' }, { oldSeoHours: 8, newSeoHours: 8, oldBlogsPerMonth: 1, newBlogsPerMonth: 2 }]) {
        const { change } = await submit(body);
        assert.equal(change.effectiveDate, null);
        assert.equal(change.entryId, null);
        assert.deepEqual(change.metadata, { note: null, ...body });
    }
});

test('amendments default to today PT and derive the actor and client from authorization', async () => {
    const { change } = await submit({ ...hours, actorName: 'Forged', userId: 'other', clientId: 'other', role: 'owner' });
    assert.equal(change.effectiveDate, today);
    assert.deepEqual(change.staff, { ok: true, role: 'member', clientId, organizationId, userId, actorName: 'Staff' });
    assert.deepEqual(change.metadata, { ...hours, note: null });
    const linked = await submit({ changeLogId: entryId, approvalUrl: ' https://example.com/doc ' }, { role: 'admin' });
    assert.equal(linked.change.entryId, entryId);
    assert.equal(linked.change.metadata.approvalUrl, 'https://example.com/doc');
});

test('only owners can backdate amendments and corrections, and no role can schedule them', async () => {
    for (const correctionId of [undefined, entryId]) {
        const body = { ...hours, effectiveDate: '2026-06-30', reason: 'Approved in June' };
        for (const role of ['admin', 'member'] as const) {
            assert.equal((await submit(body, { role, correctionId })).status, 403);
        }
        const owner = { role: 'owner', correctionId } as const;
        assert.equal((await submit(body, owner)).change.effectiveDate, '2026-06-30');
        assert.equal((await submit({ ...body, effectiveDate: '2026-07-02' }, owner)).status, 400);
        assert.equal((await submit({ ...body, effectiveDate: '2026-06-31' }, owner)).status, 400);
    }
});

test('malformed amendments and unsafe approval links are rejected before writing', async () => {
    for (const body of [null, [], { effectiveDate: today }, { newSeoHours: -1 }, { newSeoHours: '8' },
        { note: 42 }, { ...hours, approvalUrl: 1 }, { ...hours, approvalUrl: 'javascript:alert(1)' }]) {
        assert.equal((await submit(body)).status, 400, JSON.stringify(body));
    }
});

test('a panel edit must include a valid client, a changed hours value and an integer blog count', async () => {
    const edit = { name: 'Pilot', status: 'active', launch_date: '2026-01-01' };
    const body = { ...hours, newSeoHours: 0, newBlogsPerMonth: 1, edit };
    const { change } = await submit(body);
    assert.deepEqual(change.edit, edit);
    assert.equal(change.metadata.newSeoHours, 0);
    for (const overrides of [{ changeLogId: entryId }, { newSeoHours: 8 }, { newBlogsPerMonth: 1.5 },
        { edit: { ...edit, name: ' ' } }, { edit: { ...edit, status: ['active'] } },
        { edit: { ...edit, launch_date: '2026-02-29' } }]) {
        assert.equal((await submit({ ...body, ...overrides })).status, 400, JSON.stringify(overrides));
    }
});

test('corrections require a date and reason and only update the targeted history entry', async () => {
    const options = { correctionId: entryId };
    for (const body of [{ reason: 'Fix' }, { effectiveDate: today }, { effectiveDate: today, reason: '   ' }]) {
        assert.equal((await submit(body, options)).status, 400);
    }
    const body = { effectiveDate: today, reason: '  Fix typo  ', changeLogId: userId, ...hours };
    const { change } = await submit(body, options);
    assert.equal(change.entryId, entryId);
    assert.equal(change.reason, 'Fix typo');
    assert.equal(change.edit, null);
    assert.deepEqual(change.metadata, {});
    for (const approvalUrl of [null, '  ']) {
        const cleared = await submit({ ...body, approvalUrl }, options);
        assert.deepEqual(cleared.change.metadata, { approvalUrl: null });
    }
    assert.equal((await submit({ ...body, approvalUrl: '/unsafe' }, options)).status, 400);
});
