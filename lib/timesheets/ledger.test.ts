import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { BOT_TIMER_TASK_DONE_NOTE, buildWeeklyLedger, ledgerLogMinutes, minutesFromHours, weekStartFor, weekDays } from './ledger.ts';
import type { LedgerLog } from './ledger.ts';

function log(overrides: Partial<LedgerLog> & { id: string; date: string }): LedgerLog {
    return {
        organizationId: 'org-1',
        clientId: 'client-a',
        clientName: 'Client A',
        taskId: 'task-1',
        taskTitle: 'On-page fixes',
        userId: 'user-carlos',
        hours: 1,
        description: '',
        countsTowardBudget: true,
        status: 'logged',
        source: 'seo_pm',
        importStatus: 'mapped',
        ...overrides,
    };
}

test('weekStartFor snaps any day to its containing Monday', () => {
    assert.equal(weekStartFor('2026-08-24'), '2026-08-24'); // Monday stays
    assert.equal(weekStartFor('2026-08-29'), '2026-08-24'); // Saturday
    assert.equal(weekStartFor('2026-08-30'), '2026-08-24'); // Sunday closes that week
});

test('Sunday closes the week that opened six days earlier, not the next one', () => {
    // The whole content of the Sunday -> Monday change. Getting it backwards
    // moves a day of work into the neighbouring week, in one direction only.
    assert.equal(weekStartFor('2026-08-23'), '2026-08-17'); // Sunday
    assert.equal(weekStartFor('2026-08-24'), '2026-08-24'); // the Monday after it
});

test('weekDays returns seven consecutive local dates, Monday first', () => {
    assert.deepEqual(weekDays('2026-08-24'), [
        '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27',
        '2026-08-28', '2026-08-29', '2026-08-30',
    ]);
});

test('weekDays crosses a month boundary without drifting', () => {
    assert.deepEqual(weekDays('2026-08-31'), [
        '2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03',
        '2026-09-04', '2026-09-05', '2026-09-06',
    ]);
});

test('same-day entries on one task collapse into a single row cell', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'a', date: '2026-08-24', hours: 1.5 }),
            log({ id: 'b', date: '2026-08-24', hours: 0.5 }),
        ],
        '2026-08-23',
    );

    assert.equal(ledger.clients.length, 1);
    const row = ledger.clients[0].rows[0];
    assert.equal(row.dailyMinutes[1], 120);
    assert.equal(row.totalMinutes, 120);
    assert.deepEqual(row.entryIds, ['a', 'b']);
});

test('rows group by client then task, with per-client and grand totals', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'a', date: '2026-08-24', hours: 1 }),
            log({ id: 'b', date: '2026-08-25', taskId: 'task-2', taskTitle: 'Content brief', hours: 2 }),
            log({
                id: 'c', date: '2026-08-26', clientId: 'client-b', clientName: 'Client B',
                taskId: 'task-3', taskTitle: 'Audit', hours: 3,
            }),
        ],
        '2026-08-23',
    );

    assert.deepEqual(ledger.clients.map(group => group.clientName), ['Client A', 'Client B']);
    assert.equal(ledger.clients[0].rows.length, 2);
    assert.equal(ledger.clients[0].totalMinutes, 180);
    assert.equal(ledger.clients[1].totalMinutes, 180);
    assert.equal(ledger.totals.totalMinutes, 360);
});

test('daily totals line up with the seven week columns', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'a', date: '2026-08-23', hours: 1 }),
            log({ id: 'b', date: '2026-08-29', hours: 2 }),
        ],
        '2026-08-23',
    );

    assert.deepEqual(ledger.totals.dailyMinutes, [60, 0, 0, 0, 0, 0, 120]);
});

test('entries outside the week are excluded', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'inside', date: '2026-08-23' }),
            log({ id: 'before', date: '2026-08-22' }),
            log({ id: 'after', date: '2026-08-30' }),
        ],
        '2026-08-23',
    );

    assert.equal(ledger.totals.totalMinutes, 60);
    assert.deepEqual(ledger.clients[0].rows[0].entryIds, ['inside']);
});

test('budget-eligible, non-budget, and internal time are distinguished', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'budget', date: '2026-08-24', hours: 2 }),
            log({ id: 'meeting', date: '2026-08-24', hours: 1, countsTowardBudget: false }),
            log({
                id: 'internal', date: '2026-08-24', hours: 3,
                clientId: undefined, clientName: undefined, countsTowardBudget: false,
            }),
        ],
        '2026-08-23',
    );

    assert.equal(ledger.totals.budgetMinutes, 120);
    assert.equal(ledger.totals.nonBudgetMinutes, 60);
    assert.equal(ledger.totals.internalMinutes, 180);
    assert.equal(ledger.totals.totalMinutes, 360);
});

test('internal time groups under an explicit internal bucket, never a guessed client', () => {
    const ledger = buildWeeklyLedger(
        [log({ id: 'i', date: '2026-08-24', clientId: undefined, clientName: undefined })],
        '2026-08-23',
    );

    assert.equal(ledger.clients[0].clientId, null);
    assert.equal(ledger.clients[0].isInternal, true);
});

test('source identity is preserved per row without duplicating the entry', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'native', date: '2026-08-24' }),
            log({ id: 'imported', date: '2026-08-25', source: 'basecamp' }),
        ],
        '2026-08-23',
    );

    const row = ledger.clients[0].rows[0];
    assert.deepEqual([...row.sources].sort(), ['basecamp', 'seo_pm']);
    assert.equal(row.entryIds.length, 2);
    assert.equal(ledger.totals.totalMinutes, 120);
});

test('unmapped imported rows are counted and surfaced as exceptions', () => {
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'orphan', date: '2026-08-24', source: 'basecamp', importStatus: 'needs_context',
                clientId: undefined, clientName: undefined, taskId: undefined, taskTitle: undefined,
            }),
            log({ id: 'ok', date: '2026-08-24' }),
        ],
        '2026-08-23',
    );

    assert.equal(ledger.totals.unmappedCount, 1);
    assert.equal(ledger.exceptions.length, 1);
    assert.equal(ledger.exceptions[0].kind, 'unmapped_import');
    assert.equal(ledger.exceptions[0].timeLogId, 'orphan');
});

test('unmapped rows sit in a review bucket, not under a guessed client', () => {
    const ledger = buildWeeklyLedger(
        [log({ id: 'orphan', date: '2026-08-24', source: 'basecamp', importStatus: 'needs_context' })],
        '2026-08-23',
    );

    const group = ledger.clients[0];
    assert.equal(group.needsReview, true);
    assert.equal(group.clientId, null);
});

test('submitted-but-unapproved rows stay in the review bucket, not under the client', () => {
    // pending_review is submitted, not approved. Showing it as ordinary client
    // time tells a manager the month is settled when it is not.
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'submitted', date: '2026-08-24', hours: 3,
                source: 'basecamp', importStatus: 'pending_review',
            }),
            log({ id: 'approved', date: '2026-08-24', hours: 1 }),
        ],
        '2026-08-23',
    );

    const review = ledger.clients.find(group => group.needsReview);
    const client = ledger.clients.find(group => group.clientId === 'client-a');
    assert.equal(review?.totalMinutes, 180);
    assert.equal(client?.totalMinutes, 60);
    assert.equal(client?.budgetMinutes, 60);
    assert.equal(ledger.totals.budgetMinutes, 60);
    assert.equal(ledger.totals.unmappedCount, 1);
    assert.deepEqual(ledger.exceptions.map(exception => exception.timeLogId), ['submitted']);
});

test('voided imports are excluded from every total', () => {
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'gone', date: '2026-08-24', hours: 5, source: 'basecamp',
                importStatus: 'voided', voidedAt: '2026-08-24T10:00:00Z',
            }),
            log({ id: 'live', date: '2026-08-24', hours: 1 }),
        ],
        '2026-08-23',
    );

    assert.equal(ledger.totals.totalMinutes, 60);
    assert.equal(ledger.totals.unmappedCount, 0);
});

test('a capped bot timer is visible for review and is not client budget time', () => {
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'capped',
                date: '2026-08-24',
                hours: 2,
                status: 'needs_review',
                description: 'Stopped automatically at the 2 hour cap.',
                taskTitle: 'Brief',
            }),
            log({ id: 'ok', date: '2026-08-24', hours: 1 }),
        ],
        '2026-08-23',
    );

    const review = ledger.clients.find(group => group.clientName === 'Bot timer review');
    const client = ledger.clients.find(group => group.clientId === 'client-a');
    assert.equal(review?.needsReview, true);
    assert.equal(review?.totalMinutes, 120);
    assert.equal(review?.rows[0].taskTitle, 'Brief');
    assert.equal(client?.budgetMinutes, 60);
    assert.equal(ledger.totals.budgetMinutes, 60);
    assert.equal(ledger.totals.unmappedCount, 0);
    assert.equal(ledger.exceptions[0]?.kind, 'bot_timer_cap');
});

test('a voided capped timer disappears from the weekly ledger and an accepted timer counts', () => {
    const capped = log({ id: 'capped', date: '2026-08-24', hours: 2, status: 'needs_review', isBotTimer: true });
    const other = log({ id: 'other', date: '2026-08-24' });
    const week = '2026-08-24';
    const baseline = buildWeeklyLedger([other], week);
    for (const voidMarkers of [
        { voidedAt: '2026-08-24T10:00:00Z' },
        { importStatus: 'voided' as const },
        { voidedAt: '2026-08-24T10:00:00Z', importStatus: 'voided' as const },
    ]) {
        assert.deepEqual(buildWeeklyLedger([other, { ...capped, ...voidMarkers }], week), baseline);
    }

    const accepted = buildWeeklyLedger([other, { ...capped, status: 'logged' }], week);
    assert.equal(accepted.clients.length, 1);
    assert.deepEqual(accepted.clients[0].rows[0].entryIds, ['other', 'capped']);
    assert.equal(accepted.totals.totalMinutes, 180);
    assert.equal(accepted.totals.budgetMinutes, 180);
    assert.deepEqual(accepted.exceptions, []);
});

test('a paused bot timer is visible and is not confirmed budget time', () => {
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'paused',
                date: '2026-08-24',
                hours: 0.5,
                status: 'paused',
                description: 'Mapped the keyword set',
                taskTitle: 'Brief',
                pausedAt: '2026-08-24T18:00:00.000Z',
            }),
            log({ id: 'ok', date: '2026-08-24', hours: 1 }),
        ],
        '2026-08-23',
        { now: new Date('2026-08-24T20:00:00.000Z') },
    );

    const paused = ledger.clients.find(group => group.clientName === 'Paused bot timers');
    const client = ledger.clients.find(group => group.clientId === 'client-a');
    assert.equal(paused?.paused, true);
    assert.equal(paused?.totalMinutes, 30);
    assert.equal(paused?.rows[0].taskTitle, 'Brief');
    assert.equal(client?.budgetMinutes, 60);
    assert.equal(ledger.totals.budgetMinutes, 60);
    assert.equal(ledger.totals.totalMinutes, 60);
    assert.equal(ledger.exceptions[0]?.kind, 'bot_timer_paused');
    assert.equal(ledger.exceptions[0]?.description.includes('7 days'), false);
});

test('a paused bot timer older than seven days is flagged and still not closed into the week total', () => {
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'stale',
                date: '2026-08-17',
                hours: 0.5,
                status: 'paused',
                taskTitle: 'Brief',
                pausedAt: '2026-08-17T18:00:00.000Z',
            }),
        ],
        '2026-08-17',
        { now: new Date('2026-08-24T18:00:00.000Z') },
    );

    assert.equal(ledger.totals.totalMinutes, 0);
    assert.equal(ledger.exceptions[0]?.kind, 'bot_timer_paused');
    assert.match(ledger.exceptions[0]?.description ?? '', /7 days/);
});

test('running timers are excluded from the ledger', () => {
    const ledger = buildWeeklyLedger(
        [log({ id: 'running', date: '2026-08-24', hours: 0, status: 'in_progress' })],
        '2026-08-23',
    );

    assert.equal(ledger.totals.totalMinutes, 0);
    assert.equal(ledger.clients.length, 0);
});

test('a ledger for a week with no entries is empty but well formed', () => {
    const ledger = buildWeeklyLedger([], '2026-08-23');

    assert.deepEqual(ledger.days.length, 7);
    assert.deepEqual(ledger.totals.dailyMinutes, [0, 0, 0, 0, 0, 0, 0]);
    assert.equal(ledger.totals.totalMinutes, 0);
    assert.deepEqual(ledger.clients, []);
});

test('minutes round half-hour and quarter-hour values exactly', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'a', date: '2026-08-24', hours: 0.25 }),
            log({ id: 'b', date: '2026-08-25', hours: 1.75 }),
        ],
        '2026-08-23',
    );

    assert.equal(ledger.totals.totalMinutes, 120);
});

test('a user filter narrows the ledger to one member', () => {
    const ledger = buildWeeklyLedger(
        [
            log({ id: 'carlos', date: '2026-08-24' }),
            log({ id: 'abel', date: '2026-08-24', userId: 'user-abel' }),
        ],
        '2026-08-23',
        { userId: 'user-abel' },
    );

    assert.equal(ledger.totals.totalMinutes, 60);
    assert.deepEqual(ledger.clients[0].rows[0].entryIds, ['abel']);
});

test('a paused bot timer written with hours 0 still shows its closed stretches in the paused total', () => {
    // Shaped like prod row 345f7727 on Nov 13: two closed stretches, 9302 s, hours left at 0.
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'paused-hours-zero',
                date: '2026-11-13',
                hours: 0,
                status: 'paused',
                isBotTimer: true,
                elapsedSeconds: 9302,
                pausedRunningSeconds: 9302.434496,
                pausedAt: '2026-11-13T22:43:17.086496+00:00',
                taskTitle: 'Build What We Buy category pages',
            }),
            log({ id: 'confirmed', date: '2026-11-13', hours: 1 }),
        ],
        '2026-11-09',
        { now: new Date('2026-11-14T00:00:00.000Z') },
    );

    const paused = ledger.clients.find(group => group.clientName === 'Paused bot timers');
    assert.equal(paused?.totalMinutes, 155);
    assert.equal(paused?.rows[0].totalMinutes, 155);
    assert.equal(ledger.totals.totalMinutes, 60, 'paused time stays out of the week total');
    const exception = ledger.exceptions.find(item => item.kind === 'bot_timer_paused');
    assert.equal(exception?.minutes, 155);
});

test('ledgerLogMinutes falls back from closed stretches to elapsed seconds to hours', () => {
    const paused = log({ id: 'p', date: '2026-11-13', hours: 0, status: 'paused', isBotTimer: true });
    assert.equal(ledgerLogMinutes({ ...paused, pausedRunningSeconds: 1184, elapsedSeconds: 60 }), 20);
    assert.equal(ledgerLogMinutes({ ...paused, elapsedSeconds: 1800 }), 30);
    assert.equal(ledgerLogMinutes({ ...paused, hours: 0.5 }), 30);
    assert.equal(ledgerLogMinutes({ ...paused, isBotTimer: false, elapsedSeconds: 1800 }), 0);
    assert.equal(ledgerLogMinutes(log({ id: 'l', date: '2026-11-13', hours: 0.25, elapsedSeconds: 3600 })), 15);
});

test('a paused bot timer counts its closed seconds whatever hours says, and confirmed rows count hours', () => {
    const seconds = fc.integer({ min: 1, max: 86_400 * 3 });
    const storedHours = fc.integer({ min: 0, max: 9999 }).map(hundredths => hundredths / 100);
    fc.assert(fc.property(seconds, storedHours, fc.boolean(), (closed, hours, viaElapsed) => {
        const paused = log({
            id: 'p', date: '2026-11-13', hours, status: 'paused', isBotTimer: true,
            ...(viaElapsed ? { elapsedSeconds: closed } : { pausedRunningSeconds: closed, elapsedSeconds: 0 }),
        });
        assert.equal(ledgerLogMinutes(paused), Math.round(closed / 60));
        const ledger = buildWeeklyLedger([paused], '2026-11-09', { now: new Date('2026-11-14T00:00:00.000Z') });
        assert.equal(ledger.clients[0]?.totalMinutes, Math.round(closed / 60));
        assert.equal(ledger.totals.totalMinutes, 0);

        const confirmed = log({ id: 'c', date: '2026-11-13', hours, elapsedSeconds: closed });
        assert.equal(ledgerLogMinutes(confirmed), minutesFromHours(hours));
    }), { seed: 20261201, numRuns: 200 });
});

test('a paused bot timer on a completed task is flagged in the paused group and the exceptions', () => {
    // Shaped like HRIG log 883a1d3a: technical-seo paused Nov 20, task done Nov 24.
    const ledger = buildWeeklyLedger(
        [
            log({
                id: 'paused-done', date: '2026-11-20', hours: 0.33, status: 'paused', isBotTimer: true,
                elapsedSeconds: 1184, pausedRunningSeconds: 1184, taskStatus: 'done',
                pausedAt: '2026-11-20T20:00:00.000Z', taskTitle: 'Site Migration audit',
            }),
            log({
                id: 'paused-open', date: '2026-11-20', hours: 0.5, status: 'paused', isBotTimer: true,
                taskId: 'task-2', taskStatus: 'in_progress', pausedAt: '2026-11-20T20:00:00.000Z',
            }),
            log({ id: 'done-human', date: '2026-11-20', hours: 1, taskStatus: 'done' }),
        ],
        '2026-11-16',
        { now: new Date('2026-11-21T00:00:00.000Z') },
    );
    const paused = ledger.clients.find(group => group.clientName === 'Paused bot timers');
    const flagged = paused?.rows.filter(row => row.taskCompleted).map(row => row.taskTitle);
    assert.deepEqual(flagged, ['Site Migration audit']);
    const exceptions = ledger.exceptions.filter(item => item.kind === 'bot_timer_paused');
    assert.deepEqual(exceptions.map(item => [item.timeLogId, item.taskCompleted ?? false]), [['paused-done', true], ['paused-open', false]]);
    assert.equal(exceptions[0].description, BOT_TIMER_TASK_DONE_NOTE);
    assert.equal(ledger.totals.totalMinutes, 60);
});
