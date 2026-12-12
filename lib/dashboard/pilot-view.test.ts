import test from 'node:test';
import assert from 'node:assert/strict';
import { pilotHref, pilotView } from './pilot-view';

test('rejects ambiguous or unsupported range and panel independently', () => {
    for (const query of ['', 'range=7&range=28&panel=analytics&panel=integrations', 'range=07&panel=other'])
        assert.deepEqual(pilotView(new URLSearchParams(query)), { days: 28, panel: 'Search Console' });
    assert.deepEqual(pilotView(new URLSearchParams('range=7&panel=other')), { days: 7, panel: 'Search Console' });
});

test('a client switch round-trips every supported view', () => {
    for (const panel of ['Analytics', 'Integrations', 'Search Console'] as const) {
        for (const days of [7, 28] as const) {
            const url = new URL(pilotHref('sample/client', { days, panel }), 'http://localhost');
            assert.equal(url.pathname, '/experience');
            assert.equal(url.searchParams.get('client'), 'sample/client');
            assert.deepEqual(pilotView(url.searchParams), { days, panel });
        }
    }
});
