import assert from 'node:assert/strict';
import test from 'node:test';
import { dateOffset } from '../gsc/history';
import type { TrackingMode } from './tracked-pages';
import { trackedPageVerdict } from './tracked-pages-verdict';

const eventDate = '2026-06-01';
function series(mode: TrackingMode, days: number, first = [5, 100], second = first) {
    const start = mode === 'launch' ? 0 : -days;
    return Array.from({ length: days - start }, (_, i) => {
        const [clicks, impressions] = i < (days - start) / 2 ? first : second;
        return { date: dateOffset(eventDate, start + i), clicks, impressions, position: 5 };
    });
}

for (const mode of ['launch', 'optimization'] as const) {
    for (const days of [14, 30, 60] as const) {
        const base = { mode, today: dateOffset(eventDate, days), eventDate };
        for (const [label, first, second] of [
            ['Win', [5, 100], [10, 150]],
            ['Needs CTR fix', [1, 100], [2, 200]],
            ['Flat', [5, 100], [5, 100]],
            ['Too early', [0, 1], [0, 1]],
        ] as const) {
            test(`${mode} · ${days}d · ${label}`, () => {
                const result = trackedPageVerdict({ ...base, daily: series(mode, days, [...first], [...second]) });
                assert.equal(result.verdict, label);
                assert.equal(result.checkpoint, days);
                assert.ok(result.reason.length > 0);
            });
        }
    }
    test(mode + ' waits for 14 elapsed days and a known event date', () => {
        const daily = series(mode, 14);
        for (const date of [null, eventDate, '2026-07-01']) {
            const result = trackedPageVerdict({ mode, eventDate: date, today: '2026-06-14', daily });
            assert.equal(result.checkpoint, null);
            assert.equal(result.verdict, 'Too early');
        }
    });
    test(mode + ' requires coverage on both sides and does not fall back to an older checkpoint', () => {
        const daily = series(mode, 60);
        const input = { mode, eventDate, today: '2026-10-01' };
        for (const rows of [daily.slice(19), daily.slice(0, -19), []]) {
            const result = trackedPageVerdict({ ...input, daily: rows });
            assert.equal(result.verdict, 'Too early');
            assert.equal(result.checkpoint, 60);
        }
    });
    test(mode + ' compares daily rates with unequal coverage and ignores later data', () => {
        const daily = series(mode, 30).slice(mode === 'launch' ? 3 : 6);
        daily.push({ date: '2026-07-01', clicks: 100, impressions: 500, position: 1 });
        const result = trackedPageVerdict({ mode, eventDate, today: '2026-07-29', daily });
        assert.equal(result.checkpoint, 30);
        assert.equal(result.verdict, 'Flat');
    });
}

const optimization = { mode: 'optimization' as const, eventDate, today: '2026-06-29' };
test('optimization needs 100 impressions before the edit, even with strong post data', () => {
    const daily = series('optimization', 14, [0, 7], [15, 200]);
    assert.equal(trackedPageVerdict({ ...optimization, daily }).verdict, 'Too early');
});
test('declining without a CTR gap is flat, while 15% daily impression lift wins', () => {
    for (const [impressions, verdict] of [[70, 'Flat'], [114, 'Flat'], [115, 'Win']] as const) {
        const daily = series('optimization', 14, [5, 100], [5, impressions]);
        assert.equal(trackedPageVerdict({ ...optimization, daily }).verdict, verdict);
    }
});
test('a launch can ramp from zero, ignoring all pre-launch traffic', () => {
    const daily = [...series('optimization', 14, [60, 200]).slice(0, 14), ...series('launch', 14, [0, 0], [4, 50])];
    assert.equal(trackedPageVerdict({ ...optimization, mode: 'launch', daily }).verdict, 'Win');
});
test('CTR uses impression-weighted position, the peer bucket when supported and the benchmark otherwise', () => {
    const daily = series('optimization', 14, [4, 100], [4, 100]);
    daily[14] = { ...daily[14], position: 3, impressions: 1300, clicks: 52 };
    const peers = Array.from({ length: 7 }, (_, i) => ({ dayId: String(i), position: 4.2, clicks: 10, impressions: 100 }));
    const result = trackedPageVerdict({ ...optimization, daily, peers });
    assert.equal(result.verdict, 'Needs CTR fix');
    assert.match(result.reason, /4%.*10%.*4.0/);
    assert.equal(trackedPageVerdict({ ...optimization, daily, peers: peers.slice(1) }).verdict, 'Win');
});
test('CTR must be strictly below half the benchmark and the rank must be measured', () => {
    const daily = series('launch', 14, [1, 40]);
    const input = { ...optimization, mode: 'launch' as const };
    assert.equal(trackedPageVerdict({ ...input, daily }).verdict, 'Flat');
    assert.equal(trackedPageVerdict({ ...input, daily: daily.map(row => ({ ...row, position: null })) }).verdict, 'Too early');
});
