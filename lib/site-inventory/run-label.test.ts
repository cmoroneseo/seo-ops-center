import assert from 'node:assert/strict';
import test from 'node:test';

import { completedCrawlLabel, runLabel } from './run-label.ts';

test('the first-crawl label requires an empty run history', () => {
    assert.equal(runLabel(undefined, []), 'Run first crawl');
});

test('completed, failed, and cancelled crawls offer a re-crawl', () => {
    for (const status of ['completed', 'failed', 'cancelled'] as const) {
        assert.equal(runLabel(undefined, [{ status }]), 'Re-crawl');
    }
});

test('an active crawl takes precedence over previous runs', () => {
    const history = [{ status: 'completed' }] as const;
    assert.equal(runLabel({ status: 'queued' }, history), 'Begin crawl');
    assert.equal(runLabel({ status: 'running' }, history), 'Resume crawl');
    assert.equal(runLabel({ status: 'paused' }, history), 'Resume crawl');
});

test('the completion label explains when earlier results were kept', () => {
    assert.equal(completedCrawlLabel(true), 'This crawl found far fewer pages than last time, so we kept the earlier results. Try Re-crawl again.');
    assert.equal(completedCrawlLabel(false), 'Crawl finished.');
});
