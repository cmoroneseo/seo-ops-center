import assert from 'node:assert/strict';
import test from 'node:test';
import { stats } from '../../components/approved/useSearch';
import { assembleDashboard } from '../agency-dashboard/portfolio';
import { dashboardWindow } from '../agency-dashboard/range';

for (const days of [7, 28] as const) {
    test(`Search Console preserves measured zeros, gaps and settlement for ${days} days`, () => {
        function card(coverage: number, preliminary: boolean) {
            const asOf = '2026-03-28';
            const range = `${days}d` as const;
            const totals = { clicks: 0, impressions: 0, positionWeight: null, days: coverage };
            return assembleDashboard({
                asOf, range, window: dashboardWindow(range, asOf),
                freshness: { latestDataDate: asOf, latestImportedAt: null, settling: true },
                clients: [{
                    id: 'mock', name: 'Sample', property: 'sc-domain:example.test', domain: 'example.test',
                    syncStatus: 'active', lastSyncedAt: null,
                }],
                aggregates: [{
                    clientId: 'mock', current: coverage ? totals : null, previous: { ...totals, days },
                    series: [], queries: [], incomplete: preliminary,
                }],
            }).cards[0];
        }
        const final = card(days, false);
        const clicks = (covered: number, preliminary: boolean) => stats(card(covered, preliminary), days, final)[0];
        assert.equal(clicks(0, false).value, null);
        assert.equal(clicks(0, false).status, 'No Search Console measurements');
        assert.match(clicks(days - 1, false).status!, /Partial coverage/);
        assert.equal(clicks(days, true).value, 0);
        assert.equal(clicks(days, true).delta, null);
        assert.equal(clicks(days, true).status, 'Preliminary data');
        assert.equal(stats(final, days, card(days, true))[0].delta, null);
        assert.equal(clicks(days, false).delta, 0);
        assert.equal(clicks(days, false).status, null);
    });
}
