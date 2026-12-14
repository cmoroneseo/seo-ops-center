import assert from 'node:assert/strict';
import test from 'node:test';
import { compareRanks, domainName, observations, summarize, needsBrief } from './intelligence';
import type { TopicalMapRecord } from '../types';

test('comparison deduplicates keyword variants and retains unknown ranks', () => {
    const a = {
        domain: 'client.com',
        keywords: [
            { keyword: '  Best  widgets ', position: null },
            { keyword: 'best widgets', position: 8 },
        ],
    };
    const b = {
        domain: 'rival.com',
        keywords: [
            { keyword: 'BEST WIDGETS', position: 9 },
            { keyword: 'widget price', position: 4, volume: 50 },
        ],
    };
    const result = compareRanks(a, b);
    assert.deepEqual([result.shared, result.own, result.other], [1, 1, 2]);
    assert.equal(result.rows[0].own, null);
    assert.equal(result.rows[1].own, 8);
    assert.equal(compareRanks({ ...a, keywords: a.keywords.slice(0, 1) }, b).shared, 1);
    assert.equal(domainName('https://WWW.Example.com/blog'), 'example.com');
    assert.equal(domainName('not a domain'), '');
});

test('coverage uses submitted ranks including non-top-ten observations, in chronological order', () => {
    const rows = observations(
        '2026-03-02\ta.com\ta\t20\n2026-03-01\ta.com\ta\t10\n2026-03-01\ta.com\tb\t11',
        'rank',
    );
    assert.deepEqual(
        summarize(rows, 'rank')[0].points.map((p) => p.value),
        [50, 0],
    );
});

test('brand mentions use explicit no answers and keep engines separate', () => {
    const rows = observations(
        '2026-03-01\tA\tone\tyes\n2026-03-01\ta\ttwo\tno\n2026-03-01\tB\tone\tno',
        'mention',
    );
    assert.deepEqual(
        summarize(rows, 'mention').map((s) => s.points[0].value),
        [50, 0],
    );
    for (const text of [
        '2026-02-30\tA\tone\tyes',
        '2026-03-02\tA\tone\tmaybe',
        '2026-03-01\tA\tone\tyes\n2026-03-01\ta\tONE\tno',
        '',
    ])
        assert.throws(() => observations(text, 'mention'));
    assert.throws(() => observations('2026-03-01\ta.com\tone\t0', 'rank'));
});

test('brief suggestions exclude completed, declined, outlined and drafted work', () => {
    const r = { status: 'approved', targetQuery: 'widgets' } as TopicalMapRecord;
    assert.equal(needsBrief(r), true);
    assert.equal(needsBrief({ ...r, productionStatus: 'published' }), false);
    assert.equal(needsBrief({ ...r, status: 'declined' }), false);
    assert.equal(needsBrief({ ...r, draftUrl: 'https://example.com' }), false);
    assert.equal(needsBrief({ ...r, answerBrief: { headings: ['Intro'] } } as TopicalMapRecord), false);
});
