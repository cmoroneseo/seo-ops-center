import test from 'node:test';
import assert from 'node:assert/strict';
import { evidence } from './evidence';
import { exampleBoard } from './fixture';

const board = exampleBoard();
const impact = board.impacts[board.changes[0].id];
const days = impact.series.filter(p => !p.live && !p.preliminary).map((point, i) => ({
    date: point.date, keyEvents: i < 28 ? 0 : 1, organicSessions: 5,
    clicks: Math.floor(i/7) + 10, impressions: 100, position: 10,
}));
test('organic events keep zero, exclude launch and stop at 28 days', () => {
    const read = evidence(impact.liveOn, impact.finalThrough, 'clicks', days, days);
    assert.deepEqual(read.before, {days:28,total:0});
    assert.deepEqual(read.after, {days:28,total:28});
    assert.ok(read.interval && read.interval.low > 0 && read.interval.high > 4);
});
test('gaps block the affected estimate independently', () => {
    const read = evidence(impact.liveOn, impact.finalThrough, 'clicks', days.slice(1), days.slice(1));
    assert.equal(read.interval, null);
    assert.deepEqual(read.before, {days:27,total:null});
    assert.equal(read.after.total,28);
    assert.equal(evidence(impact.liveOn, impact.finalThrough, 'ctr', days, days).interval,null);
    assert.equal(evidence(impact.liveOn, impact.liveOn, 'clicks', days, days).after.total,null);
});
