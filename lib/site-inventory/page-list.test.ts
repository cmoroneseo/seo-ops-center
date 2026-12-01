import assert from 'node:assert/strict';
import test from 'node:test';

import { pageListState } from './page-list.ts';

test('the page list stays visible throughout queued, running, and paused crawls', () => {
    const active = { activeRun: { status: 'running' }, pages: [] };
    for (const status of ['queued', 'running', 'paused'] as const) {
        const inventory = { ...active, activeRun: { status } };
        assert.equal(pageListState(inventory), 'waiting');
        assert.equal(pageListState({ ...inventory, pages: [{}] }), 'list');
    }
});

test('the page list is shown after completion and hidden before the first crawl', () => {
    assert.equal(pageListState(undefined), 'hidden');
    assert.equal(pageListState({ pages: [] }), 'hidden');
    assert.equal(pageListState({ latestCompletedRun: { status: 'completed' }, pages: [] }), 'list');
});
