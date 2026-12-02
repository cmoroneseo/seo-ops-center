import assert from 'node:assert/strict';
import test from 'node:test';

import { pickCurrentCompletedRun } from './current-run.ts';

const run = (processed_count: number, configured_host = 'example.com') => ({ processed_count, configured_host });

const large = run(200);
const small = run(19);
const cases = [
    { name: 'keeps the 200-page crawl after two 19-page re-crawls', runs: [run(19), small, large], current: large },
    { name: 'accepts a 150-page re-crawl after 200 pages', runs: [run(150), large] },
    { name: 'keeps the earlier crawl just below half', runs: [run(99), large], current: large },
    { name: 'accepts a crawl at exactly half', runs: [run(100), large] },
    { name: 'accepts a shrink from 8 pages to 2', runs: [run(2), run(8)] },
    { name: 'accepts a crawl for a changed host', runs: [run(19, 'new.example.com'), large] },
    { name: 'accepts growth from 19 pages to 200', runs: [large, small] },
    { name: 'accepts a 190-page recovery after a rejected 19-page crawl', runs: [run(190), small, large] },
    { name: 'accepts a single run', runs: [small] },
    { name: 'returns no runs for empty history', runs: [] },
];

for (const { name, runs, current = runs[0] } of cases) {
    test(name, () => {
        const result = pickCurrentCompletedRun(runs);
        assert.equal(result.current, current);
        assert.equal(result.newest, runs[0]);
        assert.equal(result.keptEarlier, current !== runs[0]);
    });
}
