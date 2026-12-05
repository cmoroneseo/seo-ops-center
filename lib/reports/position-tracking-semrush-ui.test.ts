import assert from 'node:assert/strict';
import test from 'node:test';
import { averagePositionTrend, changeDisplay, columnDate, generatedLabel, reportSubtitle, locationsTriggerLabel, rangeTriggerLabel, rankingsPrintTitle } from './position-tracking-semrush-ui';

const campaigns = ['Corona, California', 'Riverside', 'San Bernardino', 'Orange County'].map((location, index) => ({
    id: String(index), title: location, location, device: 'Mobile', engine: 'Google', language: 'en', trackedTarget: 'example.com', businessName: null,
}));

test('location labels describe the selection', () => {
    assert.equal(locationsTriggerLabel(null, campaigns), 'All locations');
    assert.equal(locationsTriggerLabel('0', campaigns), 'Corona, California (Google · Mobile)');
});

test('range labels show saved check dates without repeating the year', () => {
    assert.equal(rangeTriggerLabel('last_month', null), 'Last month');
    assert.equal(rangeTriggerLabel('last_month', { priorDate: '2026-11-01', currentDate: '2026-11-30' }), 'Last month · Nov 1 – 30, 2026');
    assert.equal(rangeTriggerLabel('last_3_months', { priorDate: '2026-09-01', currentDate: '2026-11-30' }), 'Last 3 months · Sep 1 – Nov 30, 2026');
    assert.equal(rangeTriggerLabel('last_month', { priorDate: '2026-10-28', currentDate: '2026-11-28' }), 'Last month · Oct 28 – Nov 28, 2026');
    assert.equal(rangeTriggerLabel('custom', { priorDate: '2025-12-28', currentDate: '2026-01-28' }), 'Custom · Dec 28, 2025 – Jan 28, 2026');
});

test('change labels distinguish movement from missing rankings', () => {
    const examples = [
        [3, 1, '+2', 'up'], [2, 4, '−2', 'down'], [5, 5, '0', 'same'],
        [null, 3, 'New', 'up'], [7, null, 'Dropped out', 'down'], [null, null, '—', 'muted'],
    ] as const;
    for (const [priorPosition, position, text, tone] of examples) {
        assert.deepEqual(changeDisplay({ priorPosition, position }), { text, tone });
    }
});

test('column dates use the UTC day and short month', () => {
    assert.equal(columnDate('2026-11-01'), '01 Nov');
});

test('report subtitles distinguish calendar-start ranges from other ranges', () => {
    assert.equal(reportSubtitle('2026-11-01', '2026-11-30'), 'November Keyword Report');
    assert.equal(reportSubtitle('2026-11-03', '2026-11-28'), 'Keyword Report, Nov 3 – Nov 28, 2026');
});

test('generated labels use the date in Los Angeles', () => {
    assert.equal(generatedLabel(new Date('2026-12-05T04:00:00Z')), 'Generated on December 4, 2026');
});

test('the average uses common dates and counts unranked keywords as 100', () => {
    const rows = [5, 5, 7, 13, 18, 18, 22, 24, 31, null].map(position => ({
        history: [{ date: '2026-11-30', position }],
    }));
    rows[0].history.push({ date: '2026-11-01', position: 3 });
    assert.deepEqual(averagePositionTrend(rows), [{ date: '2026-11-30', position: 24.3 }]);
    assert.deepEqual(averagePositionTrend([]), []);
    assert.deepEqual(averagePositionTrend([...rows, { history: [] }]), []);
});

test('print titles describe the months and years of the saved checks', () => {
    const client = 'Sample Client (fake data)';
    const title = (prior: string, current: string) => rankingsPrintTitle(client, prior, current);
    assert.equal(title('2026-11-01', '2026-11-30'), `${client} – Keyword rankings – November 2026`);
    assert.equal(title('2026-09-01', '2026-11-30'), `${client} – Keyword rankings – September–November 2026`);
    assert.equal(title('2026-12-15', '2027-01-15'), `${client} – Keyword rankings – December 2026–January 2027`);
});
