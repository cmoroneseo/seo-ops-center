export type PublishStatus = 'scheduled' | 'published' | 'on_hold';

export interface ItemPublishingFields {
  publish_status?: PublishStatus | null;
  scheduled_on?: string | null;
  scheduled_time?: string | null;
  hold_reason?: string | null;
  internal_approved_by?: string | null;
  internal_approved_at?: string | null;
}

// Read the stored calendar date and clock as written, regardless of the viewer's time zone.
const calendarDate = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
});
const wallClock = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC',
});
const approvalDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles',
});

/** payloadDate is the content date already formatted for the current view. */
export function displaySchedule(item: ItemPublishingFields, payloadDate = ''): string {
  if (!item.scheduled_on) return item.publish_status === 'on_hold' ? 'No date' : payloadDate;

  const date = calendarDate.format(new Date(item.scheduled_on));
  if (!item.scheduled_time) return date;

  const time = wallClock.format(new Date(`${item.scheduled_on}T${item.scheduled_time.slice(0, 5)}:00Z`));
  return `${date} · ${time} PT`;
}

const statusLabels = {
  scheduled: 'Scheduled',
  published: 'Published',
  on_hold: 'On hold',
} satisfies Record<PublishStatus, string>;

export function publishStatusLabel(status: PublishStatus | null | undefined): string | null {
  return status ? statusLabels[status] : null;
}

export function internalApprovalLine(item: ItemPublishingFields): string | null {
  if (!item.internal_approved_by || !item.internal_approved_at) return null;
  return `Approved internally by ${item.internal_approved_by} · ${approvalDate.format(new Date(item.internal_approved_at))}`;
}
