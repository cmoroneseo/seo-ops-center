import assert from 'node:assert/strict';
import test from 'node:test';
import {
    addMonths, allocateCatchupHours, catchupPlanStatus, plannedHoursThrough, spreadCatchupPlan,
} from './plan-math';

test('an even spread covers the remaining balance and puts remainder cents on the last month', () => {
    const plan = spreadCatchupPlan({ remainingHours: 12.24, planStartMonth: '2027-01', targetMonth: '2027-03' });
    assert.deepEqual(plan.months.map(row => row.extraHours), [4.08, 4.08, 4.08]);
    assert.equal(plannedHoursThrough(plan.months, '2027-03'), 12.24);
    const uneven = spreadCatchupPlan({ remainingHours: 10, planStartMonth: '2027-01', targetMonth: '2027-03' });
    assert.deepEqual(uneven.months.map(row => row.extraHours), [3.33, 3.33, 3.34]);
    assert.equal(plannedHoursThrough(uneven.months, '2027-03'), 10);
});

test('hours above the monthly budget apply to the balance and stay inside the planned extra', () => {
    const within = allocateCatchupHours({ loggedHours: 6, normalHours: 3, remainingHours: 12.24, plannedExtraHours: 4.08 });
    assert.equal(within.appliedHours, 3);
    assert.equal(within.overBudget, false);
    assert.equal(within.effectiveBudgetHours, 7.08);
    const over = allocateCatchupHours({ loggedHours: 8, normalHours: 3, remainingHours: 12.24, plannedExtraHours: 4.08 });
    assert.equal(over.appliedHours, 5);
    assert.equal(over.overBudget, true);
    assert.equal(over.overBudgetHours, 0.92);
    const noPlan = allocateCatchupHours({ loggedHours: 6, normalHours: 3, remainingHours: 12.24 });
    assert.equal(noPlan.overBudget, false);
});

test('status stays Catching up until a closed month falls short, then Behind pace, then Back on track', () => {
    const plan = spreadCatchupPlan({ remainingHours: 12.24, planStartMonth: '2027-01', targetMonth: '2027-03' }).months;
    const base = {
        remainingHours: 12.24, storedStatus: 'catching_up', planStartMonth: '2027-01',
        targetMonth: '2027-03', plan, currentMonthPT: '2027-01',
        recovery: [] as { month: string; overageHours: number }[],
    };
    assert.equal(catchupPlanStatus(base), 'catching_up');
    assert.equal(catchupPlanStatus({ ...base, currentMonthPT: '2027-02', recovery: [{ month: '2027-01', overageHours: 4.08 }] }), 'catching_up');
    assert.equal(catchupPlanStatus({ ...base, currentMonthPT: '2027-02', recovery: [{ month: '2027-01', overageHours: 1 }] }), 'behind_pace');
    assert.equal(catchupPlanStatus({ ...base, remainingHours: 0, currentMonthPT: '2027-02' }), 'back_on_track');
    assert.equal(catchupPlanStatus({ ...base, storedStatus: 'closed', remainingHours: 4 }), 'closed');
    assert.equal(catchupPlanStatus({ ...base, currentMonthPT: '2027-04', remainingHours: 2 }), 'behind_pace');
});

test('seeded plan, pace and allocation invariants over 600 cases', () => {
    let seed = 196;
    const random = (limit: number) => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return Math.floor(seed / 2 ** 32 * limit);
    };
    for (let i = 0; i < 600; i++) {
        const remaining = random(2000) / 100;
        const span = 1 + random(8);
        const planStartMonth = addMonths('2027-01', random(8));
        const targetMonth = addMonths(planStartMonth, span - 1);
        const plan = spreadCatchupPlan({ remainingHours: remaining, planStartMonth, targetMonth });
        const sum = plan.months.reduce((total, row) => total + Math.round(row.extraHours * 100), 0);
        assert.equal(sum, Math.round(remaining * 100));
        assert.equal(plan.months.length, span);
        for (let m = 1; m < plan.months.length; m++) {
            assert.ok(Math.abs(plan.months[m].extraHours - plan.months[0].extraHours) <= 0.01 + 1e-9
                || m === plan.months.length - 1);
        }
        const logged = random(800) / 100;
        const normal = random(400) / 100;
        const extra = plan.months[0].extraHours;
        const allocated = allocateCatchupHours({
            loggedHours: logged, normalHours: normal, remainingHours: remaining, plannedExtraHours: extra,
        });
        assert.ok(allocated.appliedHours <= remaining + 1e-9);
        assert.equal(allocated.overBudget, logged > normal + Math.min(remaining, extra || remaining) + 1e-9);
        const recovered = Math.min(remaining, random(Math.round(remaining * 100) + 1) / 100);
        const status = catchupPlanStatus({
            remainingHours: remaining - recovered, storedStatus: 'catching_up',
            planStartMonth, targetMonth, plan: plan.months,
            recovery: recovered ? [{ month: planStartMonth, overageHours: recovered }] : [],
            currentMonthPT: planStartMonth,
        });
        assert.equal(status, remaining - recovered <= 0 ? 'back_on_track' : 'catching_up');
    }
});
