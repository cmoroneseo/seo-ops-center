import { createClient } from './client';
import { setupBudgetMonth } from '../client-setup';
import { TimeLog, SessionNote, TimerAttempt } from '../types';
import {
    sumBudgetHoursByClient,
    sumTrackedHoursByClient,
    sumInternalHours,
} from '../time-budget-logic';
import { noteTimeLogSaved } from '../dashboard/my-time';
import { deleteTimeLogAcrossSystems, TIME_LOG_NOT_WRITABLE } from '../time-log-deletion';
import {
    requestTimeLogBasecampSync,
    type ClientBasecampSyncResult,
} from '../basecamp/client-sync';
import { noticeForBasecampResult, publishTimeLogBasecampNotice } from '../basecamp/sync-notice';
import { clientBasecampTimesheetEnabled } from '../basecamp/send-default';
import {
    timerAttemptFromRow,
    timerStateFromRows,
    type TimerMutationRequest,
    type TimerStateResponse,
} from '../timer/contracts';
import {
    attachWorkedWindow,
    recordManualTimeLog,
    timeLogInsertRow,
    type TimeLogEditPatch,
} from '../timer/manual-segment';

/**
 * The only `import_status` whose hours are real, confirmed, countable time.
 *
 * Named once here because the rule is easy to forget: `time_logs.status` is the
 * timer's state, not the review state. An imported Basecamp entry is `logged`
 * from the instant it arrives and stays that way while a member is still
 * deciding what it was.
 */
export const COUNTABLE_IMPORT_STATUS = 'mapped';

/** True when this entry's hours should count toward totals shown to a human. */
export function countsAsConfirmedTime(importStatus: string | null | undefined): boolean {
    return importStatus === COUNTABLE_IMPORT_STATUS;
}

function rowToTimeLog(row: any): TimeLog {
    return timerAttemptFromRow(row);
}

function rowToStaffTimeLog(row: unknown): TimerAttempt {
    const log = timerAttemptFromRow(row);
    if (row && typeof row === 'object' && 'note' in row && typeof row.note === 'string' && row.note) {
        log.note = row.note;
    }
    return log;
}

// ---------------------------------------------------------------------------
// Basecamp timesheet sync (fire-and-forget, mirrors the task push in tasks.ts)
// ---------------------------------------------------------------------------

/**
 * Push a time log to the client's Basecamp project timesheet.
 * Server-side no-op unless the client has timesheet sync enabled;
 * only creates a new Basecamp entry when createIfMissing is true.
 */
function reportBasecampPush(timeLogId: string, result: ClientBasecampSyncResult): ClientBasecampSyncResult {
    const notice = noticeForBasecampResult(timeLogId, result);
    if (notice) publishTimeLogBasecampNotice(notice);
    return result;
}

export function pushTimeLogToBasecamp(
    timeLogId: string,
    createIfMissing = false,
): Promise<ClientBasecampSyncResult> {
    const request = createIfMissing
        ? requestTimeLogBasecampSync(timeLogId)
        : fetch('/api/integrations/basecamp/timesheet', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'sync', timeLogId, createIfMissing: false }),
        }).then(async response => {
            const payload = await response.json().catch(() => null) as {
                success?: boolean;
                skipped?: boolean;
                error?: string;
                reason?: string;
            } | null;
            if (response.ok && payload?.skipped === true) {
                const reason = typeof payload.reason === 'string' && payload.reason.trim()
                    ? payload.reason
                    : undefined;
                return { success: false, skipped: true, ...(reason ? { error: reason } : {}) };
            }
            return response.ok && payload?.success === true
                ? { success: true }
                : { success: false, error: payload?.error || payload?.reason || `Basecamp sync failed (${response.status})` };
        }).catch(error => ({
            success: false,
            error: error instanceof Error ? error.message : 'Basecamp sync failed',
        }));
    return request.then(result => reportBasecampPush(timeLogId, result));
}

/** True when this client's time entries should offer "Send to Basecamp". */
export async function getClientTimesheetSyncEnabled(clientId: string | undefined): Promise<boolean> {
    if (!clientId) return false;
    const supabase = createClient();
    if (!supabase) return false;
    try {
        const { data } = await supabase
            .from('clients')
            .select('custom_fields')
            .eq('id', clientId)
            .single();
        const cf = (data?.custom_fields as Record<string, unknown>) ?? {};
        return clientBasecampTimesheetEnabled(cf);
    } catch {
        return false;
    }
}

/**
 * Time logs for an org, optionally filtered by client and/or month (YYYY-MM).
 * Excludes in_progress entries by default — pass includeInProgress to include them.
 *
 * Also excludes imported time that has not been reviewed yet. `status` is the
 * TIMER's state ("not still running") and says nothing about whether an entry
 * has been through context capture — a Basecamp import lands as `logged` the
 * moment it arrives. Without this filter, unapproved imported hours appear as
 * ordinary confirmed time everywhere this function is read: the client activity
 * feed, the workspace budget meter, the agency dashboard and the client-portal
 * preview. Only `mapped` counts; `needs_context` and `pending_review` are still
 * being decided, and `voided` no longer exists at the provider.
 */
export async function getTimeLogs(
    organizationId: string,
    opts: {
        clientId?: string;
        /** Limit to one member. An org-wide read must not be treated as that member's day. */
        userId?: string;
        /** Exact `time_logs.date` (YYYY-MM-DD). Use the member's local calendar date. */
        onDate?: string;
        /** Let capacity surfaces distinguish unavailable data from zero hours. */
        throwOnError?: boolean;
        month?: string;
        /** Allocate onboarding effort to the confirmed launch month without changing recorded dates. */
        budgetMonth?: boolean;
        /** Include private notes for staff time-entry views. */
        includePrivateNotes?: boolean;
        includeInProgress?: boolean;
        /** Review surfaces that deliberately show unapproved imports. */
        includeUnreviewedImports?: boolean;
        /**
         * Include bot timers stopped at a configured length cap. They stay out of
         * budget reads. The client activity feed is where the owner reviews them.
         */
        includeNeedsReview?: boolean;
    } = {},
): Promise<TimeLog[]> {
    const supabase = createClient();
    if (!supabase) { if (opts.throwOnError) throw new Error('Time data unavailable'); return []; }
    try {
        let q = supabase.from('time_logs').select('*, clients(name, launch_date, onboarding_date, setup_scope, status), tasks(title), time_log_segments!time_log_segments_time_log_id_fkey(*)').eq('organization_id', organizationId);
        if (opts.includeNeedsReview) q = q.in('status', ['logged', 'needs_review', 'paused']);
        else if (!opts.includeInProgress) q = q.eq('status', 'logged');
        if (!opts.includeUnreviewedImports) q = q.eq('import_status', COUNTABLE_IMPORT_STATUS);
        if (opts.clientId) q = q.eq('client_id', opts.clientId);
        if (opts.userId) q = q.eq('user_id', opts.userId);
        if (opts.onDate) q = q.eq('date', opts.onDate);
        else if (opts.month) {
            const [y, m] = opts.month.split('-').map(Number);
            const lastDay = new Date(y, m, 0).getDate();
            const end = `${opts.month}-${String(lastDay).padStart(2, '0')}`;
            if (opts.budgetMonth) {
                let clients = supabase.from('clients').select('id').eq('organization_id', organizationId)
                    .gte('launch_date', `${opts.month}-01`).lte('launch_date', end)
                    .neq('status', 'onboarding').not('setup_scope', 'is', null);
                if (opts.clientId) clients = clients.eq('id', opts.clientId);
                const launchClients = await clients;
                if (launchClients.error) throw launchClients.error;
                const ids = (launchClients.data ?? []).map((c: { id: string }) => c.id);
                q = q.lte('date', end);
                q = ids.length ? q.or(`date.gte.${opts.month}-01,client_id.in.(${ids.join(',')})`) : q.gte('date', `${opts.month}-01`);
            } else q = q.gte('date', `${opts.month}-01`).lte('date', end);
        }
        const { data, error } = await q.order('date', { ascending: false });
        if (error) throw error;
        const rows = opts.budgetMonth && opts.month ? (data || []).filter((row: { date: string; clients: { status: string; launch_date: string | null; onboarding_date: string | null; setup_scope: import('../client-setup').ClientSetupScope | null } | null }) => {
            const client = row.clients;
            return setupBudgetMonth(row.date, client?.status === 'onboarding' ? null : client?.launch_date, client?.onboarding_date, client?.setup_scope) === opts.month;
        }) : data || [];
        return rows.map(opts.includePrivateNotes ? rowToStaffTimeLog : rowToTimeLog);
    } catch (err) {
        console.error('Error fetching time logs:', err);
        if (opts.throwOnError) throw err;
        return [];
    }
}

const TIME_LOG_WITH_SEGMENTS = '*, clients(name), tasks(title), time_log_segments!time_log_segments_time_log_id_fkey(*)';

/** Read an entry and its segments with the signed-in client's RLS. */
export async function getTimeLogById(id: string): Promise<TimerAttempt | null> {
    const supabase = createClient();
    if (!supabase) return null;
    const { data, error } = await supabase.from('time_logs').select(TIME_LOG_WITH_SEGMENTS).eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? rowToStaffTimeLog(data) : null;
}

/**
 * Finalized time for one task, with its recorded segments, for the task
 * detail panel's Time Logged section. Ordered newest first.
 */
export async function getTaskTimeLogs(taskId: string, alsoTaskIds: string[] = []): Promise<TimerAttempt[]> {
    const supabase = createClient();
    if (!supabase) return [];
    const taskIds = [taskId, ...alsoTaskIds.filter(id => id && id !== taskId)];
    try {
        const { data, error } = await supabase
            .from('time_logs')
            .select(TIME_LOG_WITH_SEGMENTS)
            .in('task_id', taskIds)
            .or('status.eq.logged,status.eq.paused,and(status.eq.in_progress,bot_key_id.not.is.null)')
            // Voided and still-in-review imports are not time the task has
            // consumed; the timesheet already excludes them.
            .eq('import_status', COUNTABLE_IMPORT_STATUS)
            .order('date', { ascending: false });
        if (error) throw error;
        return (data || []).map(rowToStaffTimeLog);
    } catch (err) {
        console.error('Error fetching task time logs:', err);
        return [];
    }
}

/** Retry a failed Basecamp push for one finalized, owned time log. */
export async function retryTimeLogBasecampSync(timeLogId: string): Promise<TimerStateResponse> {
    return mutateTimer({ action: 'retry_basecamp', timeLogId });
}

function localDateKey(value: Date): string {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Segment-backed attempts that can produce actual-time cards in a visible
 * planner range. Open attempts are included regardless of their original date
 * so a session that crosses midnight remains visible until it is finalized.
 */
export async function getTimerAttemptsForRange(
    organizationId: string,
    rangeStart: Date,
    rangeEnd: Date,
): Promise<TimerAttempt[]> {
    const supabase = createClient();
    if (!supabase) return [];
    try {
        const selection = '*, clients(name), tasks(title), time_log_segments!time_log_segments_time_log_id_fkey(*)';
        const lastVisibleInstant = new Date(rangeEnd.getTime() - 1);
        const [logged, open] = await Promise.all([
            supabase
                .from('time_logs')
                .select(selection)
                .eq('organization_id', organizationId)
                .eq('status', 'logged')
                // Without this the calendar keeps drawing a block for a log
                // that was voided at Basecamp, while the timesheet (rightly)
                // stops counting it — the two views then disagree about a day.
                .eq('import_status', COUNTABLE_IMPORT_STATUS)
                // Load consumed session snapshots even if the work was logged
                // on a different day, so its planned block cannot reappear.
                .or(`and(date.gte.${localDateKey(rangeStart)},date.lte.${localDateKey(lastVisibleInstant)}),and(planned_starts_at.gte.${rangeStart.toISOString()},planned_starts_at.lt.${rangeEnd.toISOString()})`),
            supabase
                .from('time_logs')
                .select(selection)
                .eq('organization_id', organizationId)
                .eq('status', 'in_progress')
                // A bot timer is the owner's row, but it is not his running timer.
                .is('bot_key_id', null),
        ]);
        if (logged.error) throw logged.error;
        if (open.error) throw open.error;

        const rows = [...(logged.data ?? []), ...(open.data ?? [])];
        return rows.map(rowToStaffTimeLog);
    } catch (error) {
        console.error('Error fetching timer attempts for planner:', error);
        return [];
    }
}

/**
 * Hours consumed against each client's SEO budget for a month.
 *
 * Deliberately excludes internal work (no client) and anything flagged
 * `countsTowardBudget: false` — a client meeting is tracked and may be billable,
 * but it must not eat deliverable hours. Use getTrackedHoursByClient when you
 * want everything regardless of budget treatment.
 */
export async function getLoggedHoursByClient(
    organizationId: string,
    month: string,
    clientId?: string,
): Promise<Record<string, number>> {
    return sumBudgetHoursByClient(await getTimeLogs(organizationId, { month, budgetMonth: true, clientId }));
}

/** Every tracked hour against a client, budget-consuming or not. */
export async function getTrackedHoursByClient(
    organizationId: string,
    month: string,
): Promise<Record<string, number>> {
    return sumTrackedHoursByClient(await getTimeLogs(organizationId, { month }));
}

/** Hours with no client attached — internal meetings, admin, and the like. */
export async function getInternalHours(
    organizationId: string,
    month: string,
): Promise<number> {
    return sumInternalHours(await getTimeLogs(organizationId, { month }));
}

export async function createTimeLog(
    // clientId is no longer required: internal work has no client (migration 030).
    log: Partial<TimeLog> & { organizationId: string; hours: number },
    // Basecamp push is independent of counts_toward_budget: a client meeting is
    // excluded from SEO budget but still belongs on their Basecamp timesheet.
    // workedWindow is the actual clock, stored as a closed segment. It is not
    // planned_starts_at, which would hide the forecast this entry answers.
    opts: {
        syncToBasecamp?: boolean;
        waitForBasecampSync?: boolean;
        workedWindow?: { startedAt: string; endedAt: string } | null;
    } = {},
): Promise<{
    success: boolean;
    data?: TimeLog;
    error?: string;
    basecampSync?: ClientBasecampSyncResult;
    /** The log was saved. The calendar placement was not. */
    segmentWarning?: string;
}> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    try {
        const recorded = await recordManualTimeLog({
            async insertLog(row) {
                const { data, error } = await supabase.from('time_logs').insert([row]).select().single();
                return { data, error: error ? { message: error.message } : null };
            },
            async insertSegment(row) {
                const { error } = await supabase.from('time_log_segments').insert(row);
                return { error: error ? { message: error.message } : null };
            },
            pushBasecamp: pushTimeLogToBasecamp,
        }, timeLogInsertRow(log), opts);
        if (!recorded.success || !recorded.data) {
            return noteTimeLogSaved({ success: false as const, error: recorded.error ?? 'Time entry was not saved' });
        }
        return noteTimeLogSaved({
            success: true as const,
            data: rowToTimeLog(recorded.data),
            ...(recorded.segmentWarning ? { segmentWarning: recorded.segmentWarning } : {}),
            ...(recorded.basecampSync ? { basecampSync: recorded.basecampSync } : {}),
        });
    } catch (err: any) {
        console.error('Error creating time log:', err);
        return { success: false, error: err.message };
    }
}

/**
 * Place an existing hours-only entry on the calendar.
 * Only the caller's own log, and only when it has no segments yet. Hours and
 * the Basecamp timesheet are left untouched — a duration change belongs to
 * updateTimeLog, which syncs an existing entry in place.
 */
export async function setTimeLogWorkedWindow(
    timeLogId: string,
    window: { startedAt: string; endedAt: string },
): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    try {
        return await attachWorkedWindow({
            async currentUserId() {
                const { data } = await supabase.auth.getUser();
                return data.user?.id ?? null;
            },
            async getLog(id) {
                const { data, error } = await supabase
                    .from('time_logs')
                    .select('id, organization_id, user_id')
                    .eq('id', id)
                    .maybeSingle();
                return { data, error: error ? { message: error.message } : null };
            },
            async listSegments(id) {
                const { data, error } = await supabase
                    .from('time_log_segments')
                    .select('id')
                    .eq('time_log_id', id);
                return { data, error: error ? { message: error.message } : null };
            },
            async insertSegment(row) {
                const { error } = await supabase.from('time_log_segments').insert(row);
                return { error: error ? { message: error.message } : null };
            },
        }, timeLogId, window);
    } catch (err: any) {
        console.error('Error placing worked time:', err);
        return { success: false, error: err.message };
    }
}

/**
 * Log a task's reconciled completion time with an exact planner segment.
 * The database operation ID makes retries return the original entry instead of
 * duplicating it when the subsequent task-status update needs to be retried.
 */
export async function logTaskCompletionTime(input: {
    taskId: string;
    additionalMinutes: number;
    operationId: string;
    timeZone: string;
    syncToBasecamp?: boolean;
}): Promise<{ success: boolean; timeLogId?: string; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    try {
        const { data, error } = await supabase.rpc('log_task_completion_time', {
            p_task_id: input.taskId,
            p_minutes: input.additionalMinutes,
            p_operation_id: input.operationId,
            p_time_zone: input.timeZone,
            p_logged_at: new Date().toISOString(),
        });
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        const timeLogId = row?.time_log_id as string | undefined;
        if (!timeLogId) return noteTimeLogSaved({ success: false, error: 'Time entry was not returned' });
        if (input.syncToBasecamp) pushTimeLogToBasecamp(timeLogId, true);
        return noteTimeLogSaved({ success: true, timeLogId });
    } catch (error: any) {
        console.error('Error logging task completion time:', error);
        return { success: false, error: error.message };
    }
}

/** Has this planner block already been logged? Keeps the action idempotent. */
export async function getTimeLogForPlannerEvent(eventId: string): Promise<TimeLog | null> {
    const supabase = createClient();
    if (!supabase) return null;
    try {
        const { data, error } = await supabase
            .from('time_logs')
            .select('*, clients(name), tasks(title)')
            .eq('planner_event_id', eventId)
            .limit(1)
            .maybeSingle();
        if (error) throw error;
        return data ? rowToTimeLog(data) : null;
    } catch (err) {
        console.error('[time-logs] planner event lookup error:', err);
        return null;
    }
}

/** Reattach an existing event-derived entry after its original task/client choice was corrected. */
export async function reconcilePlannerEventTimeLog(
    id: string,
    patch: Pick<TimeLog,
        | 'clientId'
        | 'taskId'
        | 'date'
        | 'hours'
        | 'description'
        | 'billable'
        | 'countsTowardBudget'
        | 'plannedStartsAt'
        | 'plannedMinutes'
    >,
): Promise<{ success: boolean; data?: TimeLog; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    try {
        const { data, error } = await supabase
            .from('time_logs')
            .update({
                client_id: patch.clientId,
                task_id: patch.taskId,
                date: patch.date,
                hours: patch.hours,
                description: patch.description,
                billable: patch.billable,
                counts_toward_budget: patch.countsTowardBudget,
                planned_starts_at: patch.plannedStartsAt,
                planned_minutes: patch.plannedMinutes,
                updated_at: new Date().toISOString(),
            })
            .eq('id', id)
            .select('*, clients(name), tasks(title)')
            .single();
        if (error) throw error;
        return noteTimeLogSaved({ success: true, data: rowToTimeLog(data) });
    } catch (error: any) {
        console.error('[time-logs] planner event reconcile error:', error);
        return { success: false, error: error.message };
    }
}

export async function updateTimeLog(
    id: string,
    patch: TimeLogEditPatch,
): Promise<{ success: boolean; error?: string; basecamp?: Promise<ClientBasecampSyncResult> }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    try {
        // Map camelCase sessionNotes → snake_case session_notes for Supabase
        const { sessionNotes, ...rest } = patch;
        const dbPatch: Record<string, unknown> = { ...rest };
        if (sessionNotes !== undefined) dbPatch.session_notes = sessionNotes;
        const { data, error } = await supabase.from('time_logs').update(dbPatch).eq('id', id).select('id');
        if (error) throw error;
        // RLS filters a refused update to zero rows instead of raising an error.
        if (!data?.length) return { success: false, error: TIME_LOG_NOT_WRITABLE };
        // Keep an already-synced Basecamp entry in step (no-op otherwise)
        const basecamp = pushTimeLogToBasecamp(id, false);
        return noteTimeLogSaved({ success: true, basecamp });
    } catch (err: any) {
        console.error('Error updating time log:', err);
        return { success: false, error: err.message };
    }
}

export async function deleteTimeLog(id: string): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    try {
        // Grab the Basecamp entry ID before the row disappears
        const { data: existing, error: lookupError } = await supabase
            .from('time_logs')
            .select('basecamp_entry_id, organization_id, user_id, bot_key_id')
            .eq('id', id)
            .maybeSingle();
        if (lookupError) throw lookupError;

        return noteTimeLogSaved(await deleteTimeLogAcrossSystems({
            basecampEntryId: existing?.basecamp_entry_id,
            canRemoveLocalEntry: async () => {
                if (!existing) return true;
                const { data, error } = await supabase.rpc('time_log_write_allowed', {
                    p_organization_id: existing.organization_id,
                    p_user_id: existing.user_id,
                    p_bot_key_id: existing.bot_key_id,
                });
                // Before migration 152 is applied the function does not exist;
                // the old organization-wide policy then allows the delete.
                if (error && (error.code === 'PGRST202' || error.code === '42883')) return true;
                if (error) throw error;
                return data === true;
            },
            removeBasecampEntry: () => fetch('/api/integrations/basecamp/timesheet', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'remove',
                    entryId: existing?.basecamp_entry_id,
                    timeLogId: id,
                }),
            }),
            removeLocalEntry: async () => {
                const { data, error } = await supabase.from('time_logs').delete().eq('id', id).select('id');
                if (error) throw error;
                if (!data?.length && existing) throw new Error(TIME_LOG_NOT_WRITABLE);
            },
        }));
    } catch (err: any) {
        console.error('Error deleting time log:', err);
        return { success: false, error: err.message };
    }
}

// ─── Timer-specific functions ────────────────────────────────────────────────

const emptyTimerState = (): TimerStateResponse => ({ running: null, paused: [] });

/** Browser timer mutations contain intent only; authority is derived by the API. */
export async function mutateTimer(request: TimerMutationRequest): Promise<TimerStateResponse> {
    const response = await fetch('/api/time-tracking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
    });
    const payload = await response.json().catch(() => ({})) as TimerStateResponse & { error?: string };
    if (!response.ok) throw new Error(payload.error || 'Unable to update timer');
    return payload;
}

/** Recover every open attempt owned by the authenticated user in this org. */
export async function getOpenTimerAttempts(organizationId: string): Promise<TimerStateResponse> {
    const supabase = createClient();
    if (!supabase) return emptyTimerState();
    try {
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) return emptyTimerState();

        const { data, error } = await supabase
            .from('time_logs')
            .select('*, clients(name), tasks(title), time_log_segments!time_log_segments_time_log_id_fkey(*)')
            .eq('organization_id', organizationId)
            .eq('user_id', user.id)
            .eq('status', 'in_progress')
            .is('bot_key_id', null)
            .order('created_at', { ascending: false });
        if (error) throw error;
        return timerStateFromRows(data ?? []);
    } catch (error) {
        console.error('Error fetching open timer attempts:', error);
        return emptyTimerState();
    }
}

/** @deprecated Use mutateTimer({ action: 'start', taskId }) instead. */
export async function startTimer(opts: {
    organizationId: string;
    userId: string;
    /** Omitted for internal work — an internal 1:1 has no client. */
    clientId?: string;
    taskId?: string;
    plannerEventId?: string;
    countsTowardBudget?: boolean;
    category?: string;
}): Promise<{ success: boolean; id?: string; error?: string }> {
    if (!opts.taskId) return { success: false, error: 'A task is required to start a timer' };
    try {
        const state = await mutateTimer({ action: 'start', taskId: opts.taskId });
        return state.running
            ? { success: true, id: state.running.id }
            : { success: false, error: 'Timer did not start' };
    } catch (err: any) {
        console.error('Error starting timer:', err);
        return { success: false, error: err.message };
    }
}

/** @deprecated Use mutateTimer({ action: 'pause', timeLogId }) instead. */
export async function pauseTimer(
    id: string,
    elapsedSeconds: number,
): Promise<{ success: boolean; error?: string }> {
    void elapsedSeconds;
    try {
        await mutateTimer({ action: 'pause', timeLogId: id });
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err.message };
    }
}

/** @deprecated Use mutateTimer({ action: 'resume', timeLogId }) instead. */
export async function resumeTimer(id: string): Promise<{ success: boolean; error?: string }> {
    try {
        await mutateTimer({ action: 'resume', timeLogId: id });
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err.message };
    }
}

/** @deprecated Use begin_stop followed by finalize through mutateTimer. */
export async function stopTimer(
    id: string,
    opts: {
        hours: number;
        description: string;
        clientId?: string;
        taskId?: string;
        billable: boolean;
        countsTowardBudget?: boolean;
        category?: string;
        date: string;
        syncToBasecamp?: boolean;
    },
): Promise<{ success: boolean; error?: string }> {
    try {
        await mutateTimer({ action: 'begin_stop', timeLogId: id });
        await mutateTimer({
            action: 'finalize',
            timeLogId: id,
            description: opts.description,
            billable: opts.billable,
            countsTowardBudget: opts.countsTowardBudget ?? true,
            syncToBasecamp: opts.syncToBasecamp ?? false,
            markTaskComplete: false,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        });
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err.message };
    }
}

/** Discard an in-progress timer without logging it. */
export async function discardTimer(id: string): Promise<{ success: boolean; error?: string }> {
    try {
        await mutateTimer({ action: 'discard', timeLogId: id });
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err.message };
    }
}

/** Persist the full session_notes array for an in-progress entry. */
export async function updateSessionNotes(
    id: string,
    notes: SessionNote[],
): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    try {
        const { error } = await supabase
            .from('time_logs')
            .update({ session_notes: notes })
            .eq('id', id);
        if (error) throw error;
        return { success: true };
    } catch (err: any) {
        return { success: false, error: err.message };
    }
}

/** @deprecated Use getOpenTimerAttempts to preserve all paused attempts. */
export async function getInProgressTimer(
    organizationId: string,
    userId: string,
): Promise<TimeLog | null> {
    void userId;
    const state = await getOpenTimerAttempts(organizationId);
    return state.running ?? state.paused[0] ?? null;
}
