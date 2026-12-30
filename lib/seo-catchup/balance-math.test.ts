import assert from 'node:assert/strict';
import test from 'node:test';
import {
    computeCatchupOpeningBalance, computeCatchupOverageRecovery,
    computeCatchupRemainingBalance, isClientEligibleForMonthlyCatchup,
} from './balance-math';

const log = (date: string, hours: number) => ({ date, hours, status: 'logged', import_status: 'mapped' });
const bluu = {
    effectiveDate: '2026-07-10', prevHours: 1, newHours: 3, currentMonthPT: '2026-12',
    timeLogs: [log('2026-06-20', 3), log('2026-08-26', 0.75), log('2026-11-06', 1.18)],
};

test('Bluu opening, Basecamp credit and full-month alternative reconcile to the cent', () => {
    const opening = computeCatchupOpeningBalance(bluu);
    assert.equal(opening.periodStart, '2026-07-10');
    assert.equal(opening.periodEnd, '2026-11-30');
    assert.deepEqual(opening.breakdown.map(m => m.promisedHours), [2.42, 3, 3, 3, 3]);
    assert.deepEqual(opening.breakdown.map(m => m.prorated), [true, false, false, false, false]);
    assert.equal(opening.totalPromisedHours, 14.42);
    assert.equal(opening.totalLoggedHours, 1.93);
    assert.equal(opening.openingHours, 12.49);
    assert.equal(computeCatchupRemainingBalance({ openingHours: 12.49, adjustments: [-0.25], recoveredOverageHours: 0 }).remainingHours, 12.24);
    const timeLogs = [...bluu.timeLogs, log('2026-08-24', 0.25)];
    assert.equal(computeCatchupOpeningBalance({ ...bluu, timeLogs }).openingHours, 12.24);
    assert.equal(computeCatchupOpeningBalance({ ...bluu, timeLogs, proration: 'full_month' }).openingHours, 12.82);
});

test('only confirmed budget hours in the period count, with December joining in January', () => {
    const timeLogs = [
        ...bluu.timeLogs, log('2026-12-09', 1), log('2027-01-01', 4),
        { ...log('2026-08-26', 9), counts_toward_budget: false },
        { ...log('2026-09-20', 9), status: 'in_progress' },
        ...['voided', 'pending_review', 'needs_context'].map(import_status =>
            ({ ...log('2026-09-20', 9), source: 'basecamp', import_status })),
    ];
    assert.deepEqual(computeCatchupOpeningBalance({ ...bluu, timeLogs }), computeCatchupOpeningBalance(bluu));
    assert.equal(computeCatchupOpeningBalance({ ...bluu, timeLogs, currentMonthPT: '2027-01' }).openingHours, 14.49);
    assert.throws(() => computeCatchupOpeningBalance({ ...bluu, currentMonthPT: '2026-07' }));
});

test('campaign totals or a complete date range exclude monthly catch-up', () => {
    const campaign = { engagement_model: 'Campaign', campaign_start: null, campaign_end: null, campaign_total_hours: null };
    assert.ok(isClientEligibleForMonthlyCatchup(campaign));
    assert.ok(isClientEligibleForMonthlyCatchup({ ...campaign, campaign_start: '2026-01-01' }));
    assert.ok(!isClientEligibleForMonthlyCatchup({ ...campaign, campaign_total_hours: 50 }));
    assert.ok(!isClientEligibleForMonthlyCatchup({ ...campaign, campaign_start: '2026-01-01', campaign_end: '2026-02-01' }));
    assert.ok(isClientEligibleForMonthlyCatchup({ ...campaign, engagement_model: 'Retainer', campaign_total_hours: 50 }));
});

test('recovery uses each later closed month’s normal budget and ignores the open month', () => {
    const result = computeCatchupOverageRecovery({
        periodEnd: '2026-11-30', currentMonthPT: '2027-01', normalHours: month => month === '2026-12' ? 3 : 4,
        timeLogs: [log('2026-11-30', 8), log('2026-12-10', 4), log('2027-01-10', 4.25), log('2027-02-01', 10)],
    });
    assert.deepEqual(result.breakdown.map(m => m.overageHours), [1]);
    assert.equal(result.recoveredOverageHours, 1);
});

test('open-month overage stays out of Recovered until that month closes', () => {
    const timeLogs = [log('2026-12-15', 5)];
    const open = computeCatchupOverageRecovery({
        periodEnd: '2026-11-30', currentMonthPT: '2026-12', normalHours: 3, timeLogs,
    });
    assert.equal(open.recoveredOverageHours, 0);
    assert.deepEqual(open.breakdown, []);
    assert.equal(computeCatchupRemainingBalance({
        openingHours: 12.49, adjustments: [-0.25], recoveredOverageHours: open.recoveredOverageHours,
    }).remainingHours, 12.24);
    const closed = computeCatchupOverageRecovery({
        periodEnd: '2026-11-30', currentMonthPT: '2027-01', normalHours: 3, timeLogs,
    });
    assert.equal(closed.recoveredOverageHours, 2);
    assert.equal(computeCatchupRemainingBalance({
        openingHours: 12.49, adjustments: [-0.25], recoveredOverageHours: closed.recoveredOverageHours,
    }).remainingHours, 10.24);
});

test('seeded calendar, proration and ledger invariants over 800 cases', () => {
    let seed = 195;
    const random = (limit: number) => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return Math.floor(seed / 2 ** 32 * limit);
    };
    for (let i = 0; i < 800; i++) {
        const year = 2020 + random(12);
        const month = random(12);
        const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
        const day = 1 + random(days);
        const iso = (offset: number) => new Date(Date.UTC(year, month, offset)).toISOString().slice(0, 10);
        const prev = random(1000);
        const next = prev + 1 + random(3000);
        const currentMonthPT = iso(days + 1).slice(0, 7);
        const input = { currentMonthPT, effectiveDate: iso(day), prevHours: prev / 100, newHours: next / 100, timeLogs: [] };
        const opening = computeCatchupOpeningBalance(input);
        const expected = Math.round((prev * (day - 1) + next * (days - day + 1)) / days) / 100;
        assert.equal(opening.openingHours, expected);
        assert.ok(expected >= input.prevHours && expected <= input.newHours);
        assert.equal(opening.periodEnd, iso(days));
        assert.deepEqual(computeCatchupOpeningBalance({ ...input, timeLogs: [
            log(iso(0), 90), log(iso(day - 1), 30), log(iso(days + 1), 50),
        ] }), opening);
        const a = random(4001) - 2000;
        const b = random(4001) - 2000;
        const remaining = (extra: number) => {
            const openRecovery = computeCatchupOverageRecovery({
                currentMonthPT, periodEnd: opening.periodEnd, normalHours: input.newHours,
                timeLogs: [log(iso(0), 100), log(iso(days + 1), (next + extra) / 100)],
            });
            assert.equal(openRecovery.recoveredOverageHours, 0);
            const closedMonth = iso(days + 32).slice(0, 7);
            const { recoveredOverageHours } = computeCatchupOverageRecovery({
                currentMonthPT: closedMonth, periodEnd: opening.periodEnd, normalHours: input.newHours,
                timeLogs: [log(iso(0), 100), log(iso(days + 1), (next + extra) / 100)],
            });
            assert.equal(recoveredOverageHours, extra / 100);
            const result = computeCatchupRemainingBalance({
                openingHours: expected, adjustments: [a / 100, b / 100], recoveredOverageHours,
            });
            assert.equal(result.adjustmentTotalHours, (a + b) / 100);
            assert.equal(result.remainingHours, Math.max(0, Math.round(expected * 100) + a + b - extra) / 100);
            return result.remainingHours;
        };
        const overage = random(2500);
        assert.ok(remaining(overage) >= remaining(overage + random(4000)));
        assert.equal(remaining(10000), 0);
    }
});
