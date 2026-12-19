import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeGa4LandingPage } from '../ga4/sync';
import { buildGa4Daily, ga4LandingNorms, ga4WindowTotal } from './tracked-pages-ga4';

const key = '12voltpower.com/marine-solutions';
const root = '12voltpower.com/';
const day = '2026-11-01';

function landing(raw: string, keyEvents: number | null = 1, date = day) {
    return { date, raw, norm: normalizeGa4LandingPage(raw)!, keyEvents };
}

test('path, host and URL variants use the sync normalization and match exactly', () => {
    const norms = ga4LandingNorms([key]);
    for (const raw of [
        '/marine-solutions', '/Marine-Solutions/', '/MARINE-SOLUTIONS/?_kx=abc#section',
        '12voltpower.com/marine-solutions/', 'WWW.12VoltPower.com/Marine-Solutions?x',
        'https://www.12voltpower.com/marine-solutions/', 'http://12voltpower.com/marine-solutions#part',
    ]) {
        const row = landing(raw);
        assert.ok(norms.includes(row.norm), raw);
        assert.deepEqual(buildGa4Daily([key], [row])[key], [{ date: day, keyEvents: 1 }], raw);
    }
    const nested = '12voltpower.com/product-category/dc-power/inverter-chargers';
    assert.deepEqual(buildGa4Daily([nested], [landing('/PRODUCT-CATEGORY//dc-power/inverter-chargers/')])[nested],
        [{ date: day, keyEvents: 1 }]);
});

test('root survives normalization and never absorbs missing values or unrelated pages', () => {
    const rows = ['/', '/?utm_campaign=test', 'https://www.12voltpower.com/', '12voltpower.com/'].map(raw => landing(raw));
    assert.deepEqual(buildGa4Daily([root], rows)[root], [{ date: day, keyEvents: 4 }]);
    const rejected = ['(not set)', '/marine-solutions-landing-page', '/marine-solutions/other',
        '/other/marine-solutions', 'https://other.test/', 'other.test/marine-solutions',
        'https://shop.12voltpower.com/marine-solutions', 'https://12voltpower.com.evil.test/marine-solutions'];
    for (const raw of rejected) {
        assert.deepEqual(buildGa4Daily([root, key], [landing(raw)]), {}, raw);
    }
});

test('host-bearing landing values only count toward their own host, even with path-only norms', () => {
    const other = 'other.test/marine-solutions';
    const row = { ...landing('https://other.test/marine-solutions'), norm: '/marine-solutions' };
    assert.deepEqual(buildGa4Daily([key, other], [row]), { [other]: [{ date: day, keyEvents: 1 }] });
    assert.deepEqual(buildGa4Daily([key], [{ ...row, raw: null, norm: 'other.test/marine-solutions' }]), {});
});

test('only measured dates are emitted, combining variants without filling gaps or rounding', () => {
    const rows = [
        landing('/marine-solutions', null, '2026-10-30'),
        landing('/marine-solutions', 0, '2026-10-31'),
        landing('/marine-solutions', 1.25),
        landing('https://12voltpower.com/marine-solutions/', 2),
        landing('/', null),
    ];
    const daily = buildGa4Daily([key, root], rows);
    assert.deepEqual(daily, { [key]: [{ date: '2026-10-31', keyEvents: 0 }, { date: day, keyEvents: 3.25 }] });
    const map = new Map(daily[key].map(row => [row.date, row]));
    assert.equal(ga4WindowTotal(map, []), null);
    assert.equal(ga4WindowTotal(map, ['2026-10-30']), null);
    assert.equal(ga4WindowTotal(map, ['2026-10-30', '2026-10-31']), 0);
    assert.equal(ga4WindowTotal(map, ['2026-10-30', '2026-10-31', day]), 3.25);
});
