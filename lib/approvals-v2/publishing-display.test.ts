import assert from 'node:assert/strict';
import test from 'node:test';
import { displaySchedule, internalApprovalLine, publishStatusLabel } from './publishing-display';

test('staff schedule uses the item date and formats the stored Pacific wall-clock time', () => {
  assert.equal(displaySchedule({
    publish_status: 'scheduled', scheduled_on: '2026-12-10', scheduled_time: '09:00:00',
  }, 'Dec 7'), 'Thu, Dec 10 · 9:00 AM PT');
  assert.equal(displaySchedule({
    publish_status: 'scheduled', scheduled_on: '2026-12-10', scheduled_time: '15:30',
  }), 'Thu, Dec 10 · 3:30 PM PT');
});

test('staff schedule shows a date-only publication without a time in any process time zone', () => {
  const originalTimeZone = process.env.TZ;
  try {
    for (const zone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
      process.env.TZ = zone;
      assert.equal(displaySchedule({
        publish_status: 'published', scheduled_on: '2026-12-10', scheduled_time: null,
      }, 'Dec 7'), 'Thu, Dec 10', zone);
    }
  } finally {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  }
});

test('staff schedule preserves the formatted content date unless the item is on hold', () => {
  const payloadDate = 'Monday, December 7, 2026';
  assert.equal(displaySchedule({}, payloadDate), payloadDate);
  assert.equal(displaySchedule({ scheduled_on: null }, payloadDate), payloadDate);
  assert.equal(displaySchedule({ publish_status: 'on_hold', scheduled_on: null }, payloadDate), 'No date');
});

test('staff publishing labels distinguish each stored status and hide unset status', () => {
  assert.equal(publishStatusLabel('scheduled'), 'Scheduled');
  assert.equal(publishStatusLabel('published'), 'Published');
  assert.equal(publishStatusLabel('on_hold'), 'On hold');
  assert.equal(publishStatusLabel(null), null);
});

test('internal approval shows the approver and Pacific date when both fields are present', () => {
  const item = { internal_approved_by: 'Cassidy', internal_approved_at: '2026-12-11T02:00:00Z' };
  assert.equal(internalApprovalLine(item), 'Approved internally by Cassidy · Dec 10, 2026');
  assert.equal(internalApprovalLine({ ...item, internal_approved_by: null }), null);
  assert.equal(internalApprovalLine({ ...item, internal_approved_at: null }), null);
  assert.equal(internalApprovalLine({}), null);
});
