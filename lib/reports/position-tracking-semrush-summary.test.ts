import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSemrushReport } from './position-tracking-semrush-summary';
import type { SemrushPositionRow } from './position-tracking-semrush';

function row(keyword: string, position: number | null): SemrushPositionRow {
    return { keyword, position, priorPosition: null, priorLocalPack: false, localPack: false, volume: null, history: [], movement: null, url: null };
}

test('the report labels locations, sorts by end rank and keyword, and names the download', () => {
    const rows = [row('Unranked', null), row('Zebra', 5), row('Ant', 5), row('First', 2)];
    const report = buildSemrushReport({
        clientName: 'Sample & Client', site: 'example.com', priorDate: '2026-11-01', currentDate: '2026-11-30',
        locations: [{
            campaign: {
                id: '42_1', title: 'Target', location: 'Corona, California', device: 'Mobile',
                engine: 'Google', language: 'en', trackedTarget: 'example.com', businessName: null,
            },
            rows, total: rows.length, truncated: false,
        }],
    });
    assert.equal(report.fileName, 'sample-client-rankings-2026-11-30');
    assert.equal(report.sections[0].id, '42_1');
    assert.equal(report.sections[0].label, 'Corona, California');
    assert.deepEqual(report.sections[0].rows.map(row => row.keyword), ['First', 'Ant', 'Zebra', 'Unranked']);
    assert.equal(rows[0].keyword, 'Unranked');
});
