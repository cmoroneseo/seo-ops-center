import test from 'node:test';
import assert from 'node:assert/strict';
import { timeLogSyncState, canPushToBasecamp, timeLogBasecampCopy } from './log-sync-state.ts';
import { BASECAMP_CONFLICT_MESSAGE } from '../basecamp/timesheet-conflict.ts';

test('a log that landed reports as synced', () => {
    assert.equal(timeLogSyncState({ basecampSyncedAt: '2026-08-27T00:00:00Z' }, true), 'synced');
    assert.equal(timeLogSyncState({ basecampEntryId: 123 }, true), 'synced');
});

test('a log that was never sent is not silent', () => {
    // The bug: hours logged without ever asking for a push showed no status
    // and offered no retry, because retry was gated on a stored error.
    const state = timeLogSyncState({}, true);
    assert.equal(state, 'unsent');
    assert.equal(canPushToBasecamp(state), true);
});

test('a failed push stays pushable', () => {
    const state = timeLogSyncState({ basecampSyncError: 'HTTP 500' }, true);
    assert.equal(state, 'failed');
    assert.equal(canPushToBasecamp(state), true);
});

test('a client that does not sync timesheets advertises nothing', () => {
    const state = timeLogSyncState({}, false);
    assert.equal(state, 'not_applicable');
    assert.equal(canPushToBasecamp(state), false);
});

test('a failure is reported even when sync is currently off', () => {
    // Something was attempted and did not land; hiding that loses information.
    assert.equal(timeLogSyncState({ basecampSyncError: 'HTTP 500' }, false), 'failed');
});

test('a synced log is never offered a push', () => {
    assert.equal(canPushToBasecamp(timeLogSyncState({ basecampEntryId: 9 }, true)), false);
});

test('the row shows the stored reason, and a skip stays readable', () => {
    assert.equal(
        timeLogBasecampCopy({ basecampSyncError: 'Send the task to Basecamp first' }, true).status,
        'Send the task to Basecamp first',
    );
    const skipped = timeLogBasecampCopy({}, true, 'Skipped: timesheet sync not enabled for this client');
    assert.equal(skipped.status, 'Not sent to Basecamp');
    assert.equal(skipped.detail, 'Skipped: timesheet sync not enabled for this client');
    assert.equal(skipped.canPush, true);

    const live = timeLogBasecampCopy({}, true, 'Send the task to Basecamp first');
    assert.equal(live.status, 'Send the task to Basecamp first');
    assert.equal(live.canPush, true);
});

test('the row explains a Basecamp conflict from storage or a just-finished edit', () => {
    const expected = 'Saved in SEO Ops. Basecamp was changed separately, so it was not overwritten.';
    assert.equal(timeLogBasecampCopy({ basecampEntryId: 9, basecampSyncError: BASECAMP_CONFLICT_MESSAGE }, true).status, expected);
    assert.equal(timeLogBasecampCopy({ basecampEntryId: 9 }, true, BASECAMP_CONFLICT_MESSAGE).status, expected);
    assert.equal(timeLogBasecampCopy({ basecampEntryId: 9 }, true, 'Basecamp sync failed.').status, 'Basecamp sync failed.');
});
