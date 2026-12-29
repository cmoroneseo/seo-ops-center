import assert from 'node:assert/strict';
import test from 'node:test';

import { dateOffset } from '../gsc/history';
import { detectNewPages, type NewPageFact, type NewPagesInput } from './new-pages';

const days = Array.from({ length: 200 }, (_, i) => ({
    id: String(i), date: dateOffset('2026-01-01', i), isIncomplete: false, pageLimited: false,
}));
const fact = (day: number, page: string, impressions = 10, clicks = 1): NewPageFact =>
    ({ dayId: String(day), page, impressions, clicks });
const base: NewPagesInput = {
    domain: 'example.com', today: '2026-07-20', days, trackedKeys: [],
    facts: [fact(199, 'https://example.com/item')],
};

function ok(input: Partial<NewPagesInput>) {
    const result = detectNewPages({ ...base, ...input });
    assert.equal(result.status, 'ok');
    return result;
}

test('first positive impression anchors totals and tracking across URL variants', () => {
    const result = ok({
        trackedKeys: ['WWW.Example.com/Item/?ref=abc'],
        facts: [
            fact(199, 'https://example.com/item/#overview', 6, 3),
            fact(198, 'https://example.com/item', 0, 1),
            fact(109, 'https://example.com/item', 0, 5),
            fact(110, 'http://www.EXAMPLE.com/ITEM/?ref=shop', 4, 1),
            fact(199, 'https://example.com/another'),
            fact(0, 'https://example.com/returning', 1),
            fact(199, 'https://example.com/returning'),
            fact(109, 'https://example.com/yesterday', 1),
            fact(110, 'https://example.com/yesterday'),
        ],
    });
    assert.equal(result.historyStart, '2026-01-01');
    assert.equal(result.windowStart, '2026-04-21');
    assert.equal(result.dataThrough, '2026-07-19');
    assert.deepEqual(result.rows, [
        { pageKey: 'example.com/another', url: 'https://example.com/another', firstSeen: '2026-07-19',
            impressions: 10, clicks: 1, alreadyTracked: false },
        { pageKey: 'example.com/item', url: 'https://example.com/item', firstSeen: '2026-04-21',
            impressions: 10, clicks: 5, alreadyTracked: true },
    ]);
});

test('noise is filtered before grouping, including raw search queries on otherwise valid pages', () => {
    const noise = ['news/page/2/', 'page/3', 'feed/', 'blog/feed', 'search/results', '?s=abc', 'item?ref=1&s=',
        'cart', 'checkout/pay', 'my-account/', 'account', 'wp-admin/', 'wp-json/api', 'wp-login.php',
        'xmlrpc.php', 'wp-content/uploads/2026/asset', 'a.PDF', 'a.jpg', 'a.jpeg', 'a.png', 'a.webp', 'a.gif', 'a.xml'];
    const result = ok({ facts: [
        ...noise.map(path => fact(199, 'https://example.com/' + path)),
        fact(5, 'https://example.com/cartography?s=abc'),
        fact(199, 'bad URL'), fact(199, 'https://shop.example.com/item'), fact(199, 'https://example.com.evil.test/'),
        fact(199, 'https://example.com/item', 9), fact(199, 'https://example.com/cartography'),
    ] });
    assert.deepEqual(result.rows.map(row => row.pageKey), ['example.com/cartography']);
    assert.deepEqual(result.products, { rows: [], totalMatching: 0, capped: false });
});

test('only a healthy history can return an empty list, and incomplete days cannot establish sightings or totals', () => {
    const result = ok({
        days: days.map((day, i) => ({ ...day, isIncomplete: [1, 199].includes(i) })),
        facts: [fact(1, 'https://example.com/item'), fact(198, 'https://example.com/item'),
            fact(199, 'https://example.com/item'), fact(199, 'https://example.com/unfinished')],
    });
    assert.equal(result.dataThrough, '2026-07-18');
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].impressions, 10);
    assert.deepEqual(ok({ facts: [fact(0, 'https://example.com/item')] }).rows, []);
});

test('coverage requires enough distinct prior final days and checks gaps across all history', () => {
    for (const [reason, input] of [
        ['no_history', { days: [] }],
        ['no_history', { days: days.map(day => ({ ...day, isIncomplete: true })) }],
        ['stale', { today: '2026-07-27' }],
        ['short_history', { days: days.slice(21) }],
        ['short_history', { days: [...days.slice(21), days[21]] }],
        ['gappy', { days: days.filter((_, i) => i < 2 || i > 5) }],
        ['gappy', { days: days.filter((_, i) => i % 8 !== 2) }],
        ['gappy', { days: days.map((day, i) => ({ ...day, isIncomplete: i >= 180 && i < 184 })) }],
        ['page_limited', { days: days.map((day, i) => ({ ...day, pageLimited: i === 0 })) }],
    ] as const) {
        assert.deepEqual(detectNewPages({ ...base, ...input }), { status: 'unavailable', reason });
    }
    ok({ today: '2026-07-26', days: days.slice(20) });
    ok({ days: days.filter((_, i) => i % 10 !== 2) });
    ok({ days: days.filter((_, i) => i < 2 || i > 4) });
});

test('low volume is excluded before the stable top 50 and the count is uncapped', () => {
    const result = ok({ facts: Array.from({ length: 54 }, (_, i) =>
        fact(199, 'https://example.com/' + (100 - i), i === 53 ? 9 : 10)) });
    assert.equal(result.totalMatching, 53);
    assert.equal(result.capped, true);
    assert.equal(result.rows.length, 50);
    assert.equal(result.rows[0].pageKey, 'example.com/100');
    assert.equal(result.rows.at(-1)?.pageKey, 'example.com/96');
});

test('only the configured prefix at the start of the normalized path identifies products', () => {
    const facts = [
        fact(199, 'https://www.Example.com/PRODUCT/Boots/?ref=shop', 6),
        fact(198, 'https://example.com/product/boots#sizes', 4),
        fact(199, 'https://example.com/product/'),
        fact(199, 'https://example.com/products/boots'),
        fact(199, 'https://example.com/shop/product/boots'),
        fact(199, 'https://example.com/product/socks', 9),
    ];
    const result = ok({ facts, trackedKeys: ['example.com/product/boots'] });
    assert.deepEqual(result.rows.map(row => row.pageKey), [
        'example.com/product', 'example.com/products/boots', 'example.com/shop/product/boots',
    ]);
    assert.deepEqual(result.products, { totalMatching: 1, capped: false, rows: [
        { pageKey: 'example.com/product/boots', url: 'https://example.com/product/boots',
            firstSeen: '2026-07-18', impressions: 10, clicks: 2, alreadyTracked: true },
    ] });
    const custom = ok({ facts, productPathPrefix: '/shop/product/' });
    assert.deepEqual(custom.products.rows.map(row => row.pageKey), ['example.com/shop/product/boots']);
    assert.deepEqual(custom.rows.map(row => row.pageKey), [
        'example.com/product', 'example.com/products/boots', 'example.com/product/boots',
    ]);
});

test('each group independently keeps the first 50 by newest sighting then ascending key', () => {
    const ids = Array.from({ length: 60 }, (_, i) => String(i + 10));
    const facts = ids.flatMap((id, i) => ['', 'product/'].map(prefix =>
        fact(i < 30 ? 198 : 199, 'https://example.com/' + prefix + id)));
    const result = ok({ facts: facts.reverse() });
    for (const [prefix, group] of [['', result], ['product/', result.products]] as const) {
        assert.equal(group.totalMatching, 60);
        assert.equal(group.capped, true);
        assert.equal(group.rows.length, 50);
        assert.deepEqual(group.rows.map(row => row.pageKey),
            [...ids.slice(30), ...ids.slice(0, 20)].map(id => 'example.com/' + prefix + id));
    }
});

test('seeded histories keep unique, order-independent identities and exclude every prior sighting', () => {
    let seed = 3901;
    const random = (n: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor(seed / 2 ** 32 * n);
    };
    function shuffle<T>(items: T[]) {
        const copy = [...items];
        for (let i = copy.length - 1; i > 0; i--) {
            const j = random(i + 1);
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
    }
    for (let run = 0; run < 60; run++) {
        const facts: NewPageFact[] = [];
        const expected = { other: new Set<string>(), products: new Set<string>() };
        const variants: NewPageFact[] = [];
        for (let i = 0; i < 35; i++) {
            const product = i % 2 === 0;
            const key = (product ? 'example.com/product/p-' : 'example.com/p-') + i;
            const day = 110 + random(90);
            facts.push(fact(day, 'https://' + key, 10 + random(40)));
            variants.push(fact(day, 'http://www.' + key.toUpperCase() + '/?id=' + run + '#test'));
            if (random(3)) (product ? expected.products : expected.other).add(key);
            else facts.push(fact(random(110), 'https://' + key + '?old', 1));
            if (random(2)) facts.push(fact(110 + random(90), 'https://' + key + '/'));
        }
        const result = ok({ facts });
        assert.deepEqual(ok({ days: shuffle(days), facts: shuffle(facts) }), result);
        const withVariants = ok({ facts: [...facts, ...variants] });
        for (const [group, expanded, wanted] of [
            [result, withVariants, expected.other],
            [result.products, withVariants.products, expected.products],
        ] as const) {
            const keys = group.rows.map(row => row.pageKey);
            assert.equal(new Set(keys).size, keys.length);
            assert.deepEqual(new Set(keys), wanted);
            assert.deepEqual(expanded.rows.map(row => row.pageKey), keys);
        }
    }
});
