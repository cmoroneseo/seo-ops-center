import assert from 'node:assert/strict';
import test from 'node:test';
import { changeKind, locationsTriggerLabel, rangeTriggerLabel, rankingsPrintTitle } from './position-tracking-semrush-ui';

const campaigns = ['Corona, California', 'Riverside', 'San Bernardino', 'Orange County'].map((location, index) => ({
    id: String(index), title: location, location, device: 'Mobile', engine: 'Google', language: 'en', trackedTarget: 'example.com', businessName: null,
}));

test('location labels describe the selection', () => {
    assert.equal(locationsTriggerLabel([], campaigns), 'Choose locations');
    assert.equal(locationsTriggerLabel(['0'], campaigns), 'Corona, California');
    assert.equal(locationsTriggerLabel(['0', '2'], campaigns), '2 of 4 locations');
    assert.equal(locationsTriggerLabel(campaigns.map(campaign => campaign.id), campaigns), 'All locations');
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
        [3, 1, 'up'], [2, 4, 'down'], [5, 5, 'same'],
        [null, 3, 'new'], [7, null, 'lost'], [null, null, 'none'],
    ] as const;
    for (const [priorPosition, position, kind] of examples) {
        assert.equal(changeKind({ priorPosition, position }), kind);
    }
});

test('print titles describe the months and years of the saved checks', () => {
    const client = 'Sample Client (fake data)';
    const title = (prior: string, current: string) => rankingsPrintTitle(client, prior, current);
    assert.equal(title('2026-11-01', '2026-11-30'), `${client} – Keyword rankings – November 2026`);
    assert.equal(title('2026-09-01', '2026-11-30'), `${client} – Keyword rankings – September–November 2026`);
    assert.equal(title('2026-12-15', '2027-01-15'), `${client} – Keyword rankings – December 2026–January 2027`);
});
