import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { contractMonth, contractMonthStart, currentMonth, pacificToday } from './months';
import { isTermEffectiveDate, piecesOwed } from './terms';
import { hasContentDeliverables } from './tab-rule';
import { isDeliverablesTimelineEnabledFor } from './flags';

test('contract months clamp independently and recover the launch day', () => {
    assert.deepEqual(contractMonth('2026-01-31', 1), { number: 1, start: '2026-01-31', end: '2026-02-27' });
    assert.deepEqual(contractMonth('2026-01-31', 2), { number: 2, start: '2026-02-28', end: '2026-03-30' });
    assert.equal(contractMonthStart('2026-01-31', 3), '2026-03-31');
    assert.equal(contractMonthStart('2028-01-31', 2), '2028-02-29');
    assert.equal(contractMonthStart('2028-02-29', 13), '2029-02-28');
    assert.equal(currentMonth('2028-01-31', '2028-02-28')?.number, 1);
    assert.equal(currentMonth('2028-01-31', '2028-02-29')?.number, 2);
    assert.equal(currentMonth('2028-01-31', '2028-01-30'), null);
});

test('Pacific midnight drives the current month across both DST transition weekends', () => {
    for (const [start, before, midnight, next] of [
        ['2026-03-08', '2026-03-08T07:59:59Z', '2026-03-08T08:00:00Z', '2026-03-09T07:00:00Z'],
        ['2026-11-01', '2026-11-01T06:59:59Z', '2026-11-01T07:00:00Z', '2026-11-02T08:00:00Z'],
    ]) {
        assert.equal(currentMonth(start, pacificToday(new Date(before))), null);
        assert.equal(pacificToday(new Date(midnight)), start);
        assert.notEqual(pacificToday(new Date(next)), start);
        assert.equal(pacificToday(new Date(new Date(next).getTime() - 1)), start);
    }
});

const initial = { effectiveFrom: '2026-06-04', piecesPerMonth: 1, supersededAt: null };
const correction = { effectiveFrom: '2026-12-04', piecesPerMonth: 2, supersededAt: null };
const superseded = { effectiveFrom: '2026-11-04', piecesPerMonth: 8, supersededAt: '2026-12-10' };

test('terms preserve past N, ignore superseded rows and leave earlier N unknown', () => {
    const terms = [correction, superseded, initial];
    assert.equal(piecesOwed(terms, '2026-05-04'), null);
    assert.equal(piecesOwed(terms, '2026-11-04'), 1);
    assert.equal(piecesOwed(terms, '2026-12-04'), 2);
    assert.equal(piecesOwed([{ ...correction, piecesPerMonth: 0 }], '2026-12-04'), 0);
});

test('term effective dates must be contract-month starts', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 240 }), number => {
        const month = contractMonth('2028-01-31', number);
        assert.equal(isTermEffectiveDate('2028-01-31', month.start), true);
        assert.equal(isTermEffectiveDate('2028-01-31', month.end), false);
    }));
    assert.equal(isTermEffectiveDate(null, '2026-01-01'), false);
});

test('tab requires a positive current term at any effective date or any piece', () => {
    assert.equal(hasContentDeliverables([correction], []), true);
    assert.equal(hasContentDeliverables([superseded], []), false);
    const noBlogs = [{ ...initial, piecesPerMonth: 0 }];
    assert.equal(hasContentDeliverables(noBlogs, []), false);
    assert.equal(hasContentDeliverables(noBlogs, [{}]), true);
    assert.equal(hasContentDeliverables([], []), false);
});

test('the exact true flag and client allow-list are both required', () => {
    assert.equal(isDeliverablesTimelineEnabledFor('a', {}), false);
    assert.equal(isDeliverablesTimelineEnabledFor('a', { DELIVERABLES_TIMELINE_CLIENT_IDS: 'a' }), false);
    assert.equal(isDeliverablesTimelineEnabledFor('a', { DELIVERABLES_TIMELINE_ENABLED: 'TRUE', DELIVERABLES_TIMELINE_CLIENT_IDS: 'a' }), false);
    assert.equal(isDeliverablesTimelineEnabledFor('a', { DELIVERABLES_TIMELINE_ENABLED: 'true' }), false);
    const enabled = { DELIVERABLES_TIMELINE_ENABLED: 'true', DELIVERABLES_TIMELINE_CLIENT_IDS: ' b, a , ,' };
    assert.equal(isDeliverablesTimelineEnabledFor('a', enabled), true);
    assert.equal(isDeliverablesTimelineEnabledFor('c', enabled), false);
});

test('both workspace navigation layouts hide the client Deliverables destination when gated out', async () => {
    const { clientSections } = await import('@/lib/nav/staff-shell');
    for (const pipelineNav of [true, false]) {
        for (const deliverables of [true, false]) {
            const sections = clientSections('client', { pipelineNav, deliverables, keywordTracking: false, vault: false, campaignWorkspace: false });
            const links = sections.flatMap(section => [...section.links, ...(section.overflow ?? [])]);
            assert.equal(links.some(link => link.tab === 'deliverables'), deliverables);
        }
    }
});
