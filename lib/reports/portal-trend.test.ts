import test from 'node:test';
import assert from 'node:assert/strict';
import { scottColeSnapshot } from './client-fixture';
import { clientReportFromSnapshot, forAudience } from './render-model';

test('portal trend includes only the shared month, preserves zero and leaves unreported days blank', () => {
    const snapshot = {
        ...scottColeSnapshot(),
        gscSeries: [
            { date: '2026-09-02', present: true, clicks: 0, impressions: 25, staff: 'private' },
            { date: '2026-09-03', present: false, clicks: 9, impressions: 44 },
            { date: '2026-08-01', present: true, clicks: 50, impressions: 40 },
        ],
    };
    assert.equal(clientReportFromSnapshot(snapshot)?.trend, undefined);
    const model = clientReportFromSnapshot(snapshot, { includeTrend: true })!;
    const trend = forAudience(model, 'client').trend!;
    assert.equal(trend.length, 30);
    assert.deepEqual(trend[1], { date: '2026-09-02', clicks: 0, impressions: 25 });
    assert.equal(trend[0].clicks, null);
    assert.equal(trend[2].impressions, null);
    assert.equal(
        clientReportFromSnapshot(
            { ...snapshot, clientReport: { gscConnected: false } },
            { includeTrend: true },
        )?.trend,
        undefined,
    );
});
