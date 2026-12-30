'use client';

import { useLinkedPiecePrompt } from '@/components/deliverables/LinkedPiecePrompt';
import { WorkLinks } from '@/components/dashboard/WorkLinks';

import { ModalFocusScope } from '@/components/ui/modal-focus-scope';
import { commentAuthor } from '@/lib/tasks/comment-author';
import { memberChipLabel } from '@/lib/tasks/member-chip-label';

import { useState, useEffect, useCallback, useRef, useId } from 'react';
import { X, Clock, Calendar, Tag, Check, CheckSquare, MessageSquare, ChevronDown, Trash2, Plus, UserCircle2, PenLine, RefreshCw, Building2 } from 'lucide-react';
import {
    createTimeLog,
    getClientTimesheetSyncEnabled,
    getTaskTimeLogs,
    logTaskCompletionTime,
    retryTimeLogBasecampSync,
} from '@/lib/supabase/time-logs';
import { cn } from '@/lib/utils';
import { taskDescriptionText, taskDescriptionChanged } from '@/lib/tasks/description';
import { descriptionSaveLabel } from '@/lib/tasks/description-save';
import { useDescriptionAutosave } from '@/lib/tasks/use-description-autosave';
import { mergeSavedTask } from '@/lib/tasks/merge-saved-task';
import { basecampTodoIdFrom, taskWithBasecampLink } from '@/lib/tasks/basecamp-send-state';
import { listedSubtaskProgress, progressOf } from '@/lib/tasks/subtask-progress';
import { SubtaskProgressText } from './SubtaskProgressText';
import { Task, TaskComment, TaskStatus, TaskPriority, TaskCategory, TimerAttempt } from '@/lib/types';
import { getTask, updateTask, createTask, deleteTask, getTaskComments, createTaskComment, getClientBasecampConfig } from '@/lib/supabase/tasks';
import { PUSH_OUTCOME_MESSAGE, pushOutcomeFor, type PushOutcome } from '@/lib/timesheets/push-outcome';
import { getOrganizationMembers } from '@/lib/supabase/organizations';
import { useOrganization } from '@/components/providers/organization-provider';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { canEditTimeLog } from '@/lib/time-logs/edit-permission';
import { useTimer } from '@/components/providers/timer-provider';
import { RESUMED_OPEN_TIMER_MESSAGE, REVIEWING_TIMER_MESSAGE } from '@/lib/timer/attempt-state';
import { groupSegmentsForDisplay, sumActiveSeconds } from '@/lib/timer/segments';
import { taskStretchLines } from '@/lib/timer/task-stretches';
import { timeLogBasecampCopy } from '@/lib/timesheets/log-sync-state';
import { TIME_LOG_BASECAMP_EVENT, type TimeLogBasecampNotice, basecampSyncNotice } from '@/lib/basecamp/sync-notice';
import { completeTaskWithReconciliation } from '@/lib/tasks/task-completion';
import { TaskCompletionDrawer } from './TaskCompletionDrawer';
import { CompletionDatePrompt } from './CompletionDatePrompt';
import { startDateForDay, scheduleDateError, estimateFromInput } from '@/lib/tasks/schedule-edit';
import { parseLiveUrlInput } from '@/lib/tasks/live-url';
import { normalizeBlockedReason } from '@/lib/tasks/status';
import { PILLAR_TIME_BEHAVIOR, timeTrackingTaskId } from '@/lib/tasks/pillars';
import { queuePlanBasecampPush } from '@/lib/seo-plan/basecamp-push-queue';
import { LiveUrlControl } from './LiveUrlControl';
import { StopConfirmSheet } from '@/components/timer/StopConfirmSheet';
import { EditTimeLogSheet } from '@/components/timer/EditTimeLogSheet';
import { localTimeZone, workedWindowForEdit } from '@/lib/timer/manual-segment';
import { localDateKey } from '@/lib/tasks/my-tasks';
import { formatLoggedTotal } from '@/lib/tasks/logged-total';
import { openBotTimerPrompt, openBotTimersOnDoneTask } from '@/lib/tasks/open-bot-timer';
import { basecampSendHint, manualTimeDefaults, manualTimeWrite } from '@/lib/timer/manual-entry';
import { ReviewToggle } from '@/components/timer/ReviewToggle';
import { TaskApprovalsPanel } from '@/components/gbp-approvals/TaskApprovalsPanel';
import { TaskBasecampActions } from './TaskBasecampActions';

interface TaskDetailModalProps {
    task: Task | null;
    isOpen: boolean;
    initialCompletion?: boolean;
    /** Render the shared editor inside an existing workspace drawer. */
    embedded?: boolean;
    onClose: () => void;
    onUpdate?: (task: Task) => void;
    onDelete?: (taskId: string) => void;
    currentUserId?: string;
    /**
     * The SEO Plan pushes on its own. Hide the manual send control and queue
     * the shared push after a field save.
     */
    hideBasecampSend?: boolean;
    /** Tests pass a recorder. The modal otherwise writes the time log itself. */
    saveTimeLog?: typeof createTimeLog;
    /**
     * Tests pass the readers the send button depends on. The modal otherwise
     * uses the signed-in Supabase client.
     */
    taskReaders?: {
        getTask?: typeof getTask;
        getTaskComments?: typeof getTaskComments;
        getTaskTimeLogs?: typeof getTaskTimeLogs;
        getClientBasecampConfig?: typeof getClientBasecampConfig;
    };
    /** Tests pass the writer. The modal otherwise uses updateTask. */
    saveTask?: typeof updateTask;
}

const STATUS_OPTIONS: { value: TaskStatus; label: string }[] = [
    { value: 'todo', label: 'To Do' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'done', label: 'Done' },
];

const PRIORITY_OPTIONS: { value: TaskPriority; label: string; color: string }[] = [
    { value: 'urgent', label: 'Urgent', color: 'bg-red-600' },
    { value: 'high', label: 'High', color: 'bg-red-500' },
    { value: 'medium', label: 'Medium', color: 'bg-yellow-500' },
    { value: 'low', label: 'Low', color: 'bg-blue-400' },
];

const CATEGORY_OPTIONS: { value: TaskCategory; label: string }[] = [
    { value: 'content', label: 'Content' },
    { value: 'technical', label: 'Technical SEO' },
    { value: 'local', label: 'Local SEO' },
    { value: 'links', label: 'Link Building' },
    { value: 'strategy', label: 'Strategy' },
    { value: 'reporting', label: 'Reporting' },
    { value: 'admin', label: 'Admin' },
];

function formatClockRange(startedAt: string, endedAt?: string): string {
    const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return endedAt ? `${time(startedAt)} \u2013 ${time(endedAt)}` : time(startedAt);
}

function formatActiveDuration(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.round((seconds % 3600) / 60);
    if (hours === 0) return `${minutes}m`;
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/** One finalized entry: who, how long, which sessions, and its Basecamp state. */
function TaskTimeLogRow({
    log,
    loggerName,
    retrying,
    onRetryBasecamp,
    onEdit,
    basecampAvailable,
    syncNotice,
}: {
    log: TimerAttempt;
    loggerName?: string;
    retrying: boolean;
    onRetryBasecamp: (log: TimerAttempt) => void;
    onEdit?: () => void;
    /** Whether this client syncs timesheets at all. */
    basecampAvailable: boolean;
    /** Live send result, including a skip the row has not stored yet. */
    syncNotice?: string | null;
}) {
    const groups = groupSegmentsForDisplay(log.segments);
    const stretches = taskStretchLines(log);
    const activeSeconds = sumActiveSeconds(log.segments);

    return (
        <div className="rounded-xl border border-border bg-muted/20 px-3 py-2 space-y-1">
            <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-semibold">
                    {log.hours.toFixed(2)}h
                    {activeSeconds > 0 && (
                        <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                            {formatActiveDuration(activeSeconds)} active
                        </span>
                    )}
                </p>
                <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">
                        {log.status === 'paused' ? 'Paused' : log.date.slice(0, 10)}
                    </span>
                    {onEdit && (
                        <button type="button" onClick={onEdit} aria-label="Edit time entry" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                            <PenLine className="h-3.5 w-3.5" aria-hidden />
                        </button>
                    )}
                </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
                {loggerName ?? 'Team member'}
                {groups.length > 0 && (
                    <span className="ml-1.5">
                        {'\u00b7'} {groups.length} {groups.length === 1 ? 'session' : 'sessions'}
                    </span>
                )}
            </p>
            {stretches ? (
                <ul className="space-y-1.5" data-bot-stretches>
                    {stretches.map(stretch => (
                        <li key={`${stretch.startedAt}:${stretch.endedAt ?? 'open'}`} className="text-[11px] text-muted-foreground">
                            <span className="text-foreground">
                                {stretch.endedAt
                                    ? formatClockRange(stretch.startedAt, stretch.endedAt)
                                    : `${formatClockRange(stretch.startedAt)} · still running`}
                            </span>
                            {stretch.note && (
                                <span className="mt-0.5 block whitespace-pre-line">{stretch.note}</span>
                            )}
                        </li>
                    ))}
                </ul>
            ) : groups.length > 0 && (
                <ul className="text-[11px] text-muted-foreground/70 space-y-0.5">
                    {groups.map(group => (
                        <li key={group.startsAt}>{formatClockRange(group.startsAt, group.endsAt)}</li>
                    ))}
                </ul>
            )}
            {(() => {
                const copy = timeLogBasecampCopy(log, basecampAvailable, syncNotice);
                if (!copy.status && !copy.detail) return null;
                const failed = Boolean(log.basecampSyncError) || Boolean(syncNotice && !syncNotice.startsWith('Skipped:'));
                return (
                    <div className="space-y-0.5 pt-0.5">
                        {copy.status && (
                            <div className="flex items-center gap-2">
                                <span className={cn('text-[11px]', failed ? 'text-destructive' : 'text-muted-foreground/70')}>
                                    {copy.status}
                                </span>
                                {copy.canPush && (
                                    <button
                                        type="button"
                                        onClick={() => onRetryBasecamp(log)}
                                        disabled={retrying}
                                        className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline disabled:opacity-50"
                                    >
                                        <RefreshCw className={cn('h-3 w-3', retrying && 'animate-spin')} />
                                        {retrying ? 'Sending' : failed ? 'Retry' : 'Send'}
                                    </button>
                                )}
                            </div>
                        )}
                        {copy.detail && (
                            <p className="text-[11px] text-muted-foreground">{copy.detail}</p>
                        )}
                    </div>
                );
            })()}
        </div>
    );
}

export function TaskDetailModal({ task, isOpen, onClose, onUpdate, onDelete, currentUserId, initialCompletion = false, embedded = false, hideBasecampSend = false, saveTimeLog = createTimeLog, taskReaders, saveTask = updateTask }: TaskDetailModalProps) {
    const { organization, memberships } = useOrganization();
    const { role, userId } = useCurrentMember();
    const { check: checkLinkedPiece, prompt: linkedPiecePrompt } = useLinkedPiecePrompt(
        task?.id, isOpen && memberships.some(m => m.organizationId === task?.organizationId && m.role !== 'viewer'),
    );
    const { runningTimer, pausedTimers, startTask, pause, resume, beginStop } = useTimer();
    const [timerPending, setTimerPending] = useState(false);
    const [timerNotice, setTimerNotice] = useState<string | null>(null);
    const timerPendingRef = useRef<string | null>(null);
    const [mounted, setMounted] = useState(false);
    const [saving, setSaving] = useState(false);
    const [comments, setComments] = useState<TaskComment[]>([]);
    const [newComment, setNewComment] = useState('');
    const [postingComment, setPostingComment] = useState(false);
    const [loggedHours, setLoggedHours] = useState(0);
    const [loadingTaskTime, setLoadingTaskTime] = useState(false);
    const [timeLogs, setTimeLogs] = useState<TimerAttempt[]>([]);
    const [editingLog, setEditingLog] = useState<TimerAttempt | null>(null);
    const [retryingLogId, setRetryingLogId] = useState<string | null>(null);
    const [syncNotices, setSyncNotices] = useState<Record<string, string>>({});
    // Whether this client syncs timesheets. Needed as state, not on demand,
    // because the log rows have to say when time never reached Basecamp.
    const [basecampAvailable, setBasecampAvailable] = useState(false);
    // Whether this client takes Basecamp to-dos at all, so a task that never
    // reached Basecamp can be sent without leaving this screen.
    const [basecampTodoTarget, setBasecampTodoTarget] = useState<{ projectId: string } | null>(null);
    // The row can already hold a to-do id while the task prop still doesn't.
    // Remember it here so the button does not flip back to "Not in Basecamp"
    // when a parent ignores the updated task or has not re-rendered yet.
    const [savedTodoLink, setSavedTodoLink] = useState<{ taskId: string; todoId: string } | null>(null);
    const linkedTodoId = savedTodoLink?.taskId === task?.id ? savedTodoLink?.todoId : undefined;
    const [pushingTodo, setPushingTodo] = useState(false);
    const [todoPushOutcome, setTodoPushOutcome] = useState<PushOutcome | null>(null);
    const [subtaskNestNote, setSubtaskNestNote] = useState<string | null>(null);
    const [subtasks, setSubtasks] = useState<Task[]>([]);
    const [subtasksReady, setSubtasksReady] = useState(false);
    const [subtasksUnavailable, setSubtasksUnavailable] = useState(false);
    const taskRef = useRef(task);
    const onUpdateRef = useRef(onUpdate);
    taskRef.current = task;
    onUpdateRef.current = onUpdate;
    const savedDescriptionRef = useRef(task?.description);
    const descriptionSave = useDescriptionAutosave({
        savedText: taskDescriptionText(task?.description),
        resetKey: task?.id ?? '',
        persist: async text => {
            const current = taskRef.current;
            if (!current) return false;
            // Compare with the last saved notes, not the draft the field is showing.
            if (!taskDescriptionChanged(savedDescriptionRef.current, text)) return true;
            const result = await saveTask(current.id, { description: text, updatedBy: currentUserId });
            if (!result.success || !result.data) return false;
            savedDescriptionRef.current = result.data.description ?? text;
            const latest = taskRef.current ?? current;
            onUpdateRef.current?.(mergeSavedTask({ ...latest, description: text }, result.data));
            window.dispatchEvent(new window.Event('planner:data-changed'));
            if (hideBasecampSend) queuePlanBasecampPush(result.data.id);
            return true;
        },
    });
    const commitTitleRef = useRef<() => void>(() => undefined);
    const closePanel = () => {
        commitTitleRef.current();
        descriptionSave.flush();
        onClose();
    };
    const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
    const [addingSubtask, setAddingSubtask] = useState(false);

    // Local editable state
    const [title, setTitle] = useState('');
    const titleRef = useRef('');
    const savedTitleRef = useRef('');
    const [liveUrl, setLiveUrl] = useState<string | undefined>();
    const [status, setStatus] = useState<TaskStatus>('todo');
    const [blockedReason, setBlockedReason] = useState<string | null>(null);
    const [blockedDraft, setBlockedDraft] = useState('');
    const [blockedError, setBlockedError] = useState<string | null>(null);
    const [showBlockedForm, setShowBlockedForm] = useState(false);
    const [priority, setPriority] = useState<TaskPriority>('medium');
    const [category, setCategory] = useState<TaskCategory | ''>('');
    const fieldId = useId();
    const [dueDate, setDueDate] = useState('');
    const [startDate, setStartDate] = useState('');
    const [estimate, setEstimate] = useState('');
    const [saveError, setSaveError] = useState<string | null>(null);
    const [tags, setTags] = useState<string[]>([]);
    const [newTag, setNewTag] = useState('');
    const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
    const [orgMembers, setOrgMembers] = useState<{ id: string; name: string }[]>([]);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [showLogForm, setShowLogForm] = useState(false);
    const [logHours, setLogHours] = useState('');
    const [logDate, setLogDate] = useState(() => localDateKey());
    const [logStart, setLogStart] = useState('');
    const [logFinish, setLogFinish] = useState('');
    const [logNote, setLogNote] = useState('');
    const [logFormError, setLogFormError] = useState('');
    const [logBillable, setLogBillable] = useState(true);
    const [logCountsTowardBudget, setLogCountsTowardBudget] = useState(true);
    const [logSendOverride, setLogSendOverride] = useState<boolean | undefined>(undefined);
    const [submittingLog, setSubmittingLog] = useState(false);
    const [showCompletion, setShowCompletion] = useState(false);
    const [finishAsk, setFinishAsk] = useState<
        | { source: 'status'; next: 'save' | 'stop' | 'drawer' }
        | { source: 'subtask'; subtask: Task }
        | null
    >(null);
    const [chosenCompletedAt, setChosenCompletedAt] = useState<string | null>(null);
    const promptedCompletion = useRef(false);
    const [completing, setCompleting] = useState(false);
    const [completionError, setCompletionError] = useState<string | null>(null);
    const [completionReviewAttemptId, setCompletionReviewAttemptId] = useState<string | null>(null);
    const completionOperationId = useRef<string | null>(null);

    useEffect(() => { setMounted(true); }, []);

    // Reset state when task changes
    useEffect(() => {
        if (!task) return;
        savedDescriptionRef.current = task.description;
        savedTitleRef.current = task.title ?? '';
        titleRef.current = task.title ?? '';
        setTitle(task.title ?? '');
        setLiveUrl(task.publishedUrl);
        setStatus(task.status ?? 'todo');
        setBlockedReason(task.blockedReason?.trim() ? task.blockedReason.trim() : null);
        setBlockedDraft('');
        setBlockedError(null);
        setShowBlockedForm(false);
        setPriority(task.priority ?? 'medium');
        setCategory((task.category as TaskCategory) ?? '');
        setDueDate(task.dueDate ? task.dueDate.slice(0, 10) : '');
        setStartDate(task.startDate?.slice(0, 10) ?? '');
        setEstimate(task.estimatedHours == null ? '' : String(task.estimatedHours));
        setSaveError(null);
        setTags(task.tags ?? []);
        setAssigneeIds(task.assigneeIds ?? []);
        setLoggedHours(0);
        setTimeLogs([]);
        setLoadingTaskTime(true);
        setShowCompletion(false);
        setFinishAsk(null);
        setChosenCompletedAt(null);
        promptedCompletion.current = false;
        setCompletionError(null);
        completionOperationId.current = null;
        setSavedTodoLink(null);
        setTodoPushOutcome(null);
    }, [task?.id]);

    useEffect(() => {
        if (!isOpen || !initialCompletion || !task || task.status === 'done' || promptedCompletion.current) return;
        promptedCompletion.current = true;
        setFinishAsk({ source: 'status', next: 'drawer' });
    }, [isOpen, initialCompletion, task?.id, task?.status]);

    // Fetch org members once per organization
    useEffect(() => {
        if (!organization?.id || orgMembers.length > 0) return;
        getOrganizationMembers(organization.id).then(members => {
            setOrgMembers(members.map(m => ({
                id: m.userId,
                name: (m.user as any)?.fullName?.trim() || (m.user as any)?.email || 'Team member',
            })));
        }).catch(() => {});
    }, [organization?.id]);

    // Load comments + hours when task opens
    const publishSubtasks = useCallback((rows: Task[]) => {
        const current = taskRef.current;
        if (!current) return;
        onUpdateRef.current?.(mergeSavedTask(current, {
            ...current,
            subtasks: rows.map(row => ({ id: row.id, title: row.title, completed: row.status === 'done' })),
            subtasksState: 'ready',
        }));
    }, []);

    const loadTaskData = useCallback(async () => {
        const current = taskRef.current;
        if (!current) return;
        const requestedId = current.id;
        setLoadingTaskTime(true);
        try {
            const readComments = taskReaders?.getTaskComments ?? getTaskComments;
            const readTask = taskReaders?.getTask ?? getTask;
            const readLogs = taskReaders?.getTaskTimeLogs ?? getTaskTimeLogs;
            const [commentsData, taskData] = await Promise.all([
                readComments(requestedId),
                readTask(requestedId),
            ]);
            if (taskRef.current?.id !== requestedId) return;
            const logs = await readLogs(requestedId, taskData.subtasks.map(subtask => subtask.id));
            if (taskRef.current?.id !== requestedId) return;
            setComments(commentsData);
            setLoggedHours(taskData.loggedHours);
            setTimeLogs(logs);
            if (!taskData.task) {
                setSubtasksUnavailable(true);
                setSubtasksReady(true);
                return;
            }
            setSubtasks(taskData.subtasks);
            setSubtasksUnavailable(false);
            setSubtasksReady(true);
            const latest = taskRef.current;
            const fetchedTodoId = basecampTodoIdFrom(taskData.task.basecampTodoId);
            if (fetchedTodoId) setSavedTodoLink({ taskId: requestedId, todoId: fetchedTodoId });
            if (latest) {
                onUpdateRef.current?.(taskWithBasecampLink(latest, {
                    basecampTodoId: taskData.task.basecampTodoId,
                    basecampProjectId: taskData.task.basecampProjectId,
                    lastSyncedAt: taskData.task.lastSyncedAt,
                    subtasks: taskData.task.subtasks,
                    subtasksState: 'ready',
                }));
            }
        } catch {
            if (taskRef.current?.id === requestedId) {
                setSubtasksUnavailable(true);
                setSubtasksReady(true);
            }
        } finally {
            setLoadingTaskTime(false);
        }
    }, [taskReaders]);

    useEffect(() => {
        if (!task?.clientId) { setBasecampAvailable(false); return; }
        let cancelled = false;
        void getClientTimesheetSyncEnabled(task.clientId).then(on => {
            if (!cancelled) setBasecampAvailable(on);
        });
        return () => { cancelled = true; };
    }, [task?.clientId]);

    useEffect(() => {
        if (!task?.clientId) { setBasecampTodoTarget(null); return; }
        let cancelled = false;
        const readConfig = taskReaders?.getClientBasecampConfig ?? getClientBasecampConfig;
        void readConfig(task.clientId).then(config => {
            if (!cancelled) setBasecampTodoTarget(config);
        });
        return () => { cancelled = true; };
    }, [task?.clientId, taskReaders]);

    /**
     * Send a task to Basecamp that never made it.
     *
     * The push only ever ran once, at creation time on the timesheet import
     * screen, and a failure there left the task stranded — created here, absent
     * in Basecamp, with no route back short of making the to-do by hand.
     */
    const handlePushTodo = useCallback(async () => {
        if (!task || pushingTodo) return;
        setPushingTodo(true);
        setTodoPushOutcome(null);
        try {
            const res = await fetch('/api/integrations/basecamp/push', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'create_todo', taskId: task.id }),
            });
            const body = await res.json().catch(() => null) as { todoId?: unknown; success?: boolean; partial?: boolean; subtasksSkipped?: unknown; subtasksPreserved?: unknown; reason?: unknown } | null;
            const outcome = pushOutcomeFor(res.status, body);
            setTodoPushOutcome(outcome);
            const returnedId = basecampTodoIdFrom(body?.todoId);
            // The route writes the id before this response. Apply it now, and
            // again from the refetch below, so a parent that still holds the
            // pre-send task cannot paint "Not in Basecamp" with no error.
            if (returnedId && (outcome === 'pushed' || body?.success === true || body?.partial === true)) {
                const current = taskRef.current;
                if (current?.id === task.id) {
                    setSavedTodoLink({ taskId: task.id, todoId: returnedId });
                    onUpdateRef.current?.(taskWithBasecampLink(current, {
                        basecampTodoId: returnedId,
                        basecampProjectId: basecampTodoTarget?.projectId,
                    }));
                }
            }
            const skipped = body && typeof body.subtasksSkipped === 'number' ? body.subtasksSkipped : 0;
            const preserved = body && typeof body.subtasksPreserved === 'number' ? body.subtasksPreserved : 0;
            setSubtaskNestNote(skipped > 0
                ? typeof body?.reason === 'string'
                    ? body.reason
                    : `Sent the to-do. This list did not accept nested subtasks, so ${skipped} stayed in SEO PM only.`
                : preserved > 0
                    ? `Sent the pillar. ${preserved} existing Basecamp ${preserved === 1 ? 'to-do stays' : 'to-dos stay'} linked on ${preserved === 1 ? 'its task' : 'their tasks'}.`
                    : null);
        } catch {
            setTodoPushOutcome(pushOutcomeFor(null, null));
        } finally {
            setPushingTodo(false);
            await loadTaskData();
        }
    }, [task, pushingTodo, loadTaskData, basecampTodoTarget]);

    const rememberSyncNotice = useCallback((timeLogId: string, message: string | null) => {
        setSyncNotices(current => {
            if (!message) {
                if (!(timeLogId in current)) return current;
                const next = { ...current };
                delete next[timeLogId];
                return next;
            }
            return { ...current, [timeLogId]: message };
        });
    }, []);

    const handleRetryBasecamp = useCallback(async (log: TimerAttempt) => {
        setRetryingLogId(log.id);
        try {
            const state = await retryTimeLogBasecampSync(log.id);
            rememberSyncNotice(log.id, state.basecampMessage ?? (state.basecampStatus === 'failed' ? 'Basecamp sync failed' : null));
        } catch (error) {
            rememberSyncNotice(log.id, error instanceof Error && error.message ? error.message : 'Basecamp sync failed');
        } finally {
            setRetryingLogId(null);
            await loadTaskData();
        }
    }, [loadTaskData, rememberSyncNotice]);

    useEffect(() => {
        const onSync = (event: Event) => {
            const detail = (event as CustomEvent<TimeLogBasecampNotice>).detail;
            if (!detail?.timeLogId || !detail.message) return;
            rememberSyncNotice(detail.timeLogId, detail.message);
        };
        window.addEventListener(TIME_LOG_BASECAMP_EVENT, onSync);
        return () => window.removeEventListener(TIME_LOG_BASECAMP_EVENT, onSync);
    }, [rememberSyncNotice]);

    useEffect(() => {
        setSubtasks([]);
        setSubtasksReady(false);
        setSubtasksUnavailable(false);
    }, [task?.id]);

    useEffect(() => {
        if (isOpen && task) loadTaskData();
    }, [isOpen, task?.id, loadTaskData]);

    useEffect(() => { setEditingLog(null); }, [isOpen, task?.id]);

    const wasOpen = useRef(isOpen);
    useEffect(() => {
        if (wasOpen.current && !isOpen) descriptionSave.flush();
        wasOpen.current = isOpen;
    }, [isOpen, descriptionSave.flush]);

    // Confirmed time must appear here as soon as a Stop confirmation lands.
    useEffect(() => {
        if (!isOpen || !task) return;
        const refresh = () => { void loadTaskData(); };
        window.addEventListener('timer:data-changed', refresh);
        return () => window.removeEventListener('timer:data-changed', refresh);
    }, [isOpen, task?.id, loadTaskData]);

    const save = useCallback(async (patch: Parameters<typeof updateTask>[1]) => {
        const current = taskRef.current;
        if (!current) return;
        const optimistic = mergeSavedTask(current, { ...current, ...patch } as Task);
        onUpdateRef.current?.(optimistic);
        setSaving(true);
        setSaveError(null);
        try {
            const result = await saveTask(current.id, { ...patch, updatedBy: currentUserId });
            if (result.success && result.data) {
                if (patch.status) checkLinkedPiece(current.status, result.data);
                const latest = taskRef.current ?? optimistic;
                onUpdateRef.current?.(mergeSavedTask(latest, result.data));
                if (hideBasecampSend) queuePlanBasecampPush(result.data.id);
                return true;
            }
            onUpdateRef.current?.(current);
            setSaveError('Could not save changes. Check the task and try again.');
            return false;
        } catch {
            onUpdateRef.current?.(current);
            setSaveError('Could not confirm the save. Refresh the task before retrying.');
            return false;
        } finally { setSaving(false); }
    }, [currentUserId, hideBasecampSend, saveTask, checkLinkedPiece]);

    const handleStatusChange = async (newStatus: TaskStatus) => {
        if (newStatus === 'done' && status !== 'done') {
            setCompletionError(null);
            const running = task
                ? [runningTimer, ...pausedTimers].find(attempt => attempt?.taskId === task.id) ?? null
                : null;
            setFinishAsk({ source: 'status', next: running ? 'stop' : 'save' });
            return;
        }
        setFinishAsk(null);
        const previous = status;
        setStatus(newStatus);
        if (!await save({ status: newStatus })) setStatus(previous);
    };

    const confirmFinished = async (completedAt: string) => {
        const ask = finishAsk;
        if (!ask || !task) return;
        setChosenCompletedAt(completedAt);
        setFinishAsk(null);
        if (ask.source === 'subtask') {
            const subtask = ask.subtask;
            const previous = subtasks;
            const next = previous.map(item => item.id === subtask.id
                ? { ...item, status: 'done' as const, completedAt }
                : item);
            setSubtasks(next);
            publishSubtasks(next);
            const result = await updateTask(subtask.id, { status: 'done', completedAt, updatedBy: currentUserId });
            if (result.success && result.data) {
                checkLinkedPiece(subtask.status, result.data);
                const reconciled = next.map(item => item.id === subtask.id
                    ? { ...item, status: result.data!.status, completedAt: result.data!.completedAt }
                    : item);
                setSubtasks(reconciled);
                publishSubtasks(reconciled);
                if (hideBasecampSend) queuePlanBasecampPush(subtask.id);
                return;
            }
            setSubtasks(previous);
            publishSubtasks(previous);
            return;
        }
        if (ask.next === 'drawer') {
            setShowCompletion(true);
            return;
        }
        const previous = status;
        setStatus('done');
        setBlockedReason(null);
        setShowBlockedForm(false);
        if (!await save({ status: 'done', completedAt })) {
            setStatus(previous);
            return;
        }
        if (ask.next !== 'stop') return;
        const attempt = [runningTimer, ...pausedTimers].find(item => item?.taskId === task.id) ?? null;
        if (!attempt) return;
        try {
            if (!attempt.reviewingAt) await beginStop(attempt);
            setShowCompletion(false);
            setCompletionReviewAttemptId(attempt.id);
        } catch (error) {
            setCompletionError(error instanceof Error ? error.message : 'Unable to stop the timer.');
        }
    };

    const openAttempt = task
        ? [runningTimer, ...pausedTimers].find(attempt => attempt?.taskId === task.id) ?? null
        : null;

    const completeTask = async (additionalMinutes: number) => {
        if (!task || completing) return;
        setCompleting(true);
        setCompletionError(null);
        completionOperationId.current ??= crypto.randomUUID();
        const operationId = completionOperationId.current;
        const syncToBasecamp = additionalMinutes > 0
            ? await getClientTimesheetSyncEnabled(task.clientId)
            : false;
        const result = await completeTaskWithReconciliation({
            taskId: task.id,
            additionalMinutes,
            operationId,
        }, {
            logTime: input => logTaskCompletionTime({
                ...input,
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
                syncToBasecamp,
            }),
            markDone: async taskId => {
                const current = await getTask(taskId);
                if (current.task?.status === 'done') {
                    return { success: true, task: current.task };
                }
                const updated = await updateTask(taskId, {
                    status: 'done',
                    completedAt: chosenCompletedAt ?? undefined,
                    updatedBy: currentUserId,
                });
                if (updated.success && updated.data) checkLinkedPiece(current.task?.status ?? status, updated.data);
                return {
                    success: updated.success,
                    task: updated.data,
                    error: updated.error,
                };
            },
        });
        setCompleting(false);
        if (!result.success) {
            setCompletionError(result.timeLogId
                ? 'Time was saved, but the task could not be completed. Retry to finish it.'
                : result.error);
            return;
        }
        setStatus('done');
        setBlockedReason(null);
        setShowBlockedForm(false);
        setShowCompletion(false);
        completionOperationId.current = null;
        if (hideBasecampSend) queuePlanBasecampPush(task.id);
        onUpdate?.(result.task);
        await loadTaskData();
        window.dispatchEvent(new Event('planner:data-changed'));
        window.dispatchEvent(new Event('task:data-changed'));
    };

    const stopAndComplete = async () => {
        if (!openAttempt) return;
        try {
            if (!openAttempt.reviewingAt) await beginStop(openAttempt);
            setShowCompletion(false);
            setCompletionReviewAttemptId(openAttempt.id);
        } catch (error) {
            setCompletionError(error instanceof Error ? error.message : 'Unable to stop the timer.');
        }
    };

    const finishStopReview = async () => {
        setCompletionReviewAttemptId(null);
        if (!task) return;
        const refreshed = await getTask(task.id);
        if (refreshed.task) {
            setStatus(refreshed.task.status);
            setBlockedReason(refreshed.task.blockedReason?.trim() ? refreshed.task.blockedReason.trim() : null);
            onUpdate?.(refreshed.task);
        }
        await loadTaskData();
    };

    const saveBlockedReason = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!task || status === 'done') return;
        const parsed = normalizeBlockedReason(blockedDraft);
        if (!parsed.ok) {
            setBlockedError(parsed.error);
            return;
        }
        const previous = blockedReason;
        setBlockedReason(parsed.reason);
        setBlockedError(null);
        if (!await save({ blockedReason: parsed.reason })) {
            setBlockedReason(previous);
            return;
        }
        setShowBlockedForm(false);
        setBlockedDraft('');
    };

    const clearBlockedReason = async () => {
        const previous = blockedReason;
        setBlockedReason(null);
        setBlockedError(null);
        if (!await save({ blockedReason: null })) setBlockedReason(previous);
    };

    const handlePriorityChange = async (newPriority: TaskPriority) => {
        setPriority(newPriority);
        await save({ priority: newPriority });
    };

    const commitTitle = useCallback(async () => {
        const current = taskRef.current;
        if (!current) return;
        const next = titleRef.current.trim();
        if (next === savedTitleRef.current.trim()) return;
        if (!next) {
            titleRef.current = savedTitleRef.current;
            setTitle(savedTitleRef.current);
            setSaveError('Add a title before saving.');
            return;
        }
        if (await save({ title: next })) {
            savedTitleRef.current = next;
            window.dispatchEvent(new window.Event('planner:data-changed'));
        }
    }, [save]);
    commitTitleRef.current = () => { void commitTitle(); };

    const handleDueDateChange = async (date: string) => {
        const error = scheduleDateError(startDate, date);
        if (error) { setSaveError(error); return; }
        const previous = dueDate;
        setDueDate(date);
        if (!await save({ dueDate: date || null })) setDueDate(previous);
    };

    const handleCategoryChange = async (cat: TaskCategory | '') => {
        setCategory(cat);
        await save({ category: cat as TaskCategory || undefined });
    };

    const handleAddTag = async () => {
        const tag = newTag.trim().toLowerCase();
        if (!tag || tags.includes(tag)) { setNewTag(''); return; }
        const next = [...tags, tag];
        setTags(next);
        setNewTag('');
        await save({ tags: next });
    };

    const handleRemoveTag = async (tag: string) => {
        const next = tags.filter(t => t !== tag);
        setTags(next);
        await save({ tags: next });
    };

    const saveLiveUrl = async (taskId: string, raw: string) => {
        const parsed = parseLiveUrlInput(raw);
        if (!parsed.ok) return parsed.error;
        const result = await updateTask(taskId, { publishedUrl: parsed.publishedUrl, updatedBy: currentUserId });
        if (!result.success || !result.data) return result.error || 'Could not save that link.';
        return result.data;
    };

    const handleAddSubtask = async () => {
        const t = newSubtaskTitle.trim();
        if (!t || !task || !organization) return;
        setAddingSubtask(true);
        const result = await createTask({
            organizationId: organization.id,
            projectId: task.projectId,
            clientId: task.clientId,
            title: t,
            parentTaskId: task.id,
            priority: 'medium',
            status: 'todo',
            createdBy: currentUserId,
        });
        if (result.success && result.data) {
            const next = [...subtasks, result.data];
            setSubtasks(next);
            publishSubtasks(next);
            setNewSubtaskTitle('');
            if (hideBasecampSend) queuePlanBasecampPush(task.id);
        }
        setAddingSubtask(false);
    };

    const handleSubtaskToggle = async (subtask: Task) => {
        if (subtask.status !== 'done') {
            setFinishAsk({ source: 'subtask', subtask });
            return;
        }
        const newStatus: TaskStatus = 'todo';
        const previous = subtasks;
        const next = previous.map(item => item.id === subtask.id ? { ...item, status: newStatus } : item);
        setSubtasks(next);
        publishSubtasks(next);
        const result = await updateTask(subtask.id, { status: newStatus });
        if (result.success && result.data) {
            checkLinkedPiece(subtask.status, result.data);
            const reconciled = next.map(item => item.id === subtask.id ? { ...item, status: result.data!.status } : item);
            setSubtasks(reconciled);
            publishSubtasks(reconciled);
            if (hideBasecampSend) queuePlanBasecampPush(subtask.id);
            return;
        }
        setSubtasks(previous);
        publishSubtasks(previous);
    };

    const handlePostComment = async () => {
        if (!newComment.trim() || !task || !organization) return;
        setPostingComment(true);
        const memberName = orgMembers.find(m => m.id === currentUserId)?.name;
        const user = memberName ? undefined : (await getOrganizationMembers(organization.id))
            .find(m => m.userId === currentUserId)?.user;
        const result = await createTaskComment({
            organizationId: organization.id,
            taskId: task.id,
            authorId: currentUserId,
            authorName: memberChipLabel(memberName || user?.fullName?.trim() || user?.email || ''),
            body: newComment.trim(),
        });
        if (result.success && result.data) {
            setComments(prev => [...prev, result.data!]);
            setNewComment('');
        }
        setPostingComment(false);
    };

    const handleAssigneeToggle = async (memberId: string) => {
        const next = assigneeIds.includes(memberId)
            ? assigneeIds.filter(id => id !== memberId)
            : [...assigneeIds, memberId];
        const previous = assigneeIds;
        setAssigneeIds(next);
        if (!await save({ assigneeIds: next })) setAssigneeIds(previous);
    };

    const trackingTaskId = task ? timeTrackingTaskId(task) : undefined;
    const isThisTaskRunning = !!trackingTaskId && (runningTimer?.taskId === trackingTaskId || runningTimer?.taskId === task?.id);

    const handleTimerClick = async () => {
        if (!task || !trackingTaskId || timerPendingRef.current) return;
        timerPendingRef.current = trackingTaskId;
        setTimerPending(true);
        setTimerNotice(null);
        try {
            if (isThisTaskRunning && runningTimer) {
                await pause(runningTimer);
            } else if (openAttempt?.reviewingAt) {
                setTimerNotice(REVIEWING_TIMER_MESSAGE);
            } else if (openAttempt) {
                const ok = await resume(openAttempt);
                if (ok) setTimerNotice(RESUMED_OPEN_TIMER_MESSAGE);
            } else if (task.clientId || task.projectId) {
                await startTask({
                    clientId: task.clientId ?? task.projectId ?? '',
                    clientName: task.clientName ?? 'Unknown',
                    taskId: trackingTaskId,
                    taskTitle: task.title,
                });
            }
        } catch (error) {
            setTimerNotice(error instanceof Error ? error.message : 'Unable to update the timer.');
        } finally {
            timerPendingRef.current = null;
            setTimerPending(false);
        }
    };

    const setQuickDate = async (offset: number) => {
        const d = new Date();
        d.setDate(d.getDate() + offset);
        const iso = d.toISOString().slice(0, 10);
        await handleDueDateChange(iso);
    };

    const subtaskProgressView = !task || !subtasksReady
        ? (task?.subtasksState === 'ready' ? listedSubtaskProgress(task) : progressOf(null))
        : subtasksUnavailable
            ? { state: 'unavailable' as const, done: 0, total: 0, label: null, ids: [] as string[] }
            : progressOf(subtasks.map(row => ({ id: row.id, title: row.title, status: row.status })));

    if (!mounted || !task) return null;

    const manualPlacement = workedWindowForEdit({
        segmentCount: 0,
        date: logDate,
        startTime: logStart,
        finishTime: logFinish,
        timeZone: localTimeZone(),
    });
    const hoursLocked = Boolean(manualPlacement.window);
    const hoursValue = manualPlacement.window ? String(manualPlacement.window.hours) : logHours;
    const hoursOk = parseFloat(hoursValue) > 0;

    const panel = (
                <div data-task-panel="" className="flex flex-col h-full">
                    {/* Header */}
                    <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-background/50 shrink-0">
                        <div className="flex items-center gap-2">
                            <strong className="hidden ops-drawer-label">Task details</strong>
                            {saving && (
                                <span className="text-[10px] text-muted-foreground animate-pulse">Saving…</span>
                            )}
                        </div>
                        <div className="flex items-center gap-1">
                            {(task.clientId || task.projectId) && (
                                <button
                                    type="button"
                                    onClick={() => void handleTimerClick()}
                                    disabled={timerPending || Boolean(openAttempt?.reviewingAt && !isThisTaskRunning)}
                                    aria-busy={timerPending || undefined}
                                    title={isThisTaskRunning ? 'Pause timer' : openAttempt ? 'Resume timer' : 'Start timer'}
                                    data-task-timer={timerPending ? 'pending' : isThisTaskRunning ? 'running' : openAttempt?.reviewingAt ? 'reviewing' : openAttempt ? 'paused' : 'idle'}
                                    className={cn(
                                        "p-2 rounded-lg transition-colors text-xs font-medium flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-70",
                                        isThisTaskRunning
                                            ? "bg-[#ec4899]/15 text-[#ec4899]"
                                            : openAttempt
                                                ? "bg-amber-500/15 text-amber-500"
                                                : "hover:bg-muted text-muted-foreground"
                                    )}
                                >
                                    <Clock className="h-4 w-4" />
                                    {timerPending ? 'Starting…' : isThisTaskRunning ? 'Pause' : openAttempt?.reviewingAt ? 'In review' : openAttempt ? 'Resume' : 'Start Timer'}
                                </button>
                            )}
                            {timerNotice && <span role="status" className="max-w-[12rem] truncate text-[10px] text-muted-foreground">{timerNotice}</span>}
                            {confirmDelete ? (
                                <div className="flex items-center gap-2">
                                    <span className="text-xs text-red-500 font-medium">Delete this task?</span>
                                    <button
                                        onClick={async () => {
                                            if (!task) return;
                                            await deleteTask(task.id);
                                            onDelete?.(task.id);
                                            onClose();
                                        }}
                                        className="px-2 py-1 text-xs font-medium bg-destructive text-white rounded-md hover:bg-destructive/90 transition-colors"
                                    >
                                        Yes, delete
                                    </button>
                                    <button
                                        onClick={() => setConfirmDelete(false)}
                                        className="px-2 py-1 text-xs font-medium bg-muted text-muted-foreground rounded-md hover:bg-muted/80 transition-colors"
                                    >
                                        Cancel
                                    </button>
                                </div>
                            ) : (
                                <button
                                    onClick={() => setConfirmDelete(true)}
                                    className="p-2 hover:bg-destructive/10 rounded-lg text-muted-foreground hover:text-destructive transition-colors"
                                    title="Delete task"
                                >
                                    <Trash2 className="h-4 w-4" />
                                </button>
                            )}
                            <button
                                onClick={closePanel}
                                aria-label="Close task details"
                                className="p-2 hover:bg-muted rounded-lg text-muted-foreground transition-colors"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-6 space-y-7 custom-scrollbar">
                        {saveError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{saveError}</p>}
                        {/* Title */}
                        <div>
                            <label className="ops-task-title">
                                <span aria-hidden="true" className="hidden">{title || 'Task title…'}</span>
                                <input
                                    aria-label="Task title" type="text"
                                    disabled={saving}
                                    value={title}
                                    onChange={e => {
                                        titleRef.current = e.target.value;
                                        setTitle(e.target.value);
                                    }}
                                    onBlur={() => { void commitTitle(); }}
                                    onKeyDown={event => {
                                        if (event.key !== 'Enter') return;
                                        event.preventDefault();
                                        void commitTitle();
                                    }}
                                    className="w-full bg-transparent border-none text-xl font-bold p-0 focus:ring-0 placeholder:text-muted-foreground"
                                    placeholder="Task title…"
                                />
                            </label>
                            {task.clientName && (
                                <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                                    <Building2 className="h-3.5 w-3.5" />
                                    <span>{task.clientName}</span>
                                </div>
                            )}
                            <WorkLinks source="task" tags={task.tags} clientId={task.clientId} deliverableId={task.deliverableId} />
                            <LiveUrlControl
                                url={liveUrl}
                                category={category || task.category}
                                prominent
                                onSave={async raw => {
                                    const saved = await saveLiveUrl(task.id, raw);
                                    if (typeof saved === 'string') return saved;
                                    setLiveUrl(saved.publishedUrl);
                                    onUpdate?.(saved);
                                    return null;
                                }}
                            />
                        </div>

                        {/* Description */}
                        <div>
                            <label htmlFor={`${fieldId}-description`} className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Description</label>
                            <textarea
                                id={`${fieldId}-description`}
                                value={descriptionSave.text}
                                onChange={e => {
                                    descriptionSave.edit(e.target.value);
                                }}
                                onBlur={() => descriptionSave.flush()}
                                onKeyDown={event => {
                                    if (event.key === 'Enter' && !event.shiftKey) descriptionSave.flush();
                                }}
                                className="w-full bg-transparent border-none text-sm p-0 mt-1 focus:ring-0 resize-none min-h-[80px] placeholder:text-muted-foreground"
                                placeholder="Add details…"
                            />
                            {descriptionSaveLabel(descriptionSave.phase) && (
                                <p role="status" data-description-save={descriptionSave.phase} className="mt-1 text-[11px] text-muted-foreground">
                                    {descriptionSaveLabel(descriptionSave.phase)}
                                    {descriptionSave.phase === 'failed' && (
                                        <>
                                            {' · '}
                                            <button type="button" onClick={() => descriptionSave.retry()} className="font-medium text-primary hover:underline">Retry</button>
                                        </>
                                    )}
                                </p>
                            )}
                        </div>

                        {linkedPiecePrompt}

                        {/* Status & Priority */}
                        <div data-task-fields="" className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground" htmlFor={`${fieldId}-status`}>Status</label>
                                <div className="relative">
                                    <select
                                        id={`${fieldId}-status`}
                                        data-testid="task-status-field"
                                        disabled={saving}
                                        value={status}
                                        onChange={e => handleStatusChange(e.target.value as TaskStatus)}
                                        className="w-full appearance-none p-2 pr-8 rounded-lg border border-border bg-muted/30 text-sm focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                                    >
                                        {STATUS_OPTIONS.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </select>
                                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 opacity-50 pointer-events-none" />
                                </div>
                            </div>
                            <div className="space-y-2">
                                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Priority</label>
                                <div className="relative">
                                    <select
                                        disabled={saving}
                                        value={priority}
                                        onChange={e => handlePriorityChange(e.target.value as TaskPriority)}
                                        className="w-full appearance-none p-2 pr-8 rounded-lg border border-border bg-muted/30 text-sm focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                                    >
                                        {PRIORITY_OPTIONS.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </select>
                                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 opacity-50 pointer-events-none" />
                                </div>
                            </div>
                            {finishAsk && (
                                <div className="col-span-2">
                                    <CompletionDatePrompt
                                        pending={saving || completing}
                                        onConfirm={completedAt => { void confirmFinished(completedAt); }}
                                        onCancel={() => setFinishAsk(null)}
                                    />
                                </div>
                            )}
                        </div>

                        {status !== 'done' && (
                            <div data-testid="task-blocked-label" className="space-y-2">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Blocked</p>
                                {blockedReason ? (
                                    <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
                                        <p className="text-sm text-foreground">{blockedReason}</p>
                                        <button
                                            type="button"
                                            disabled={saving}
                                            onClick={clearBlockedReason}
                                            className="shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground"
                                        >
                                            Remove
                                        </button>
                                    </div>
                                ) : showBlockedForm ? (
                                    <form onSubmit={saveBlockedReason} className="space-y-2">
                                        <label htmlFor={`${fieldId}-blocked`} className="sr-only">Why is this blocked?</label>
                                        <input
                                            id={`${fieldId}-blocked`}
                                            value={blockedDraft}
                                            disabled={saving}
                                            maxLength={200}
                                            onChange={event => {
                                                setBlockedDraft(event.target.value);
                                                setBlockedError(null);
                                            }}
                                            placeholder="One-line reason"
                                            className="w-full rounded-lg border border-border bg-muted/30 p-2 text-sm focus:outline-none focus:ring-1 focus:ring-primary"
                                        />
                                        {blockedError && <p className="text-xs text-destructive">{blockedError}</p>}
                                        <div className="flex gap-2">
                                            <button type="submit" disabled={saving} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">Save block</button>
                                            <button type="button" disabled={saving} onClick={() => { setShowBlockedForm(false); setBlockedError(null); }} className="rounded-lg border border-border px-3 py-1.5 text-xs">Cancel</button>
                                        </div>
                                    </form>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => setShowBlockedForm(true)}
                                        className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                                    >
                                        Mark blocked
                                    </button>
                                )}
                            </div>
                        )}

                        {/* Category */}
                        <div className="space-y-2">
                            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">SEO Category</label>
                            <div className="flex flex-wrap gap-2">
                                {CATEGORY_OPTIONS.map(opt => (
                                    <button
                                        key={opt.value}
                                        aria-pressed={category === opt.value}
                                        onClick={() => handleCategoryChange(category === opt.value ? '' : opt.value)}
                                        className={cn(
                                            "px-3 py-1 rounded-full text-xs font-medium transition-all border",
                                            category === opt.value
                                                ? "bg-primary/15 border-primary text-primary"
                                                : "border-border hover:bg-muted text-muted-foreground"
                                        )}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label htmlFor={`${fieldId}-start-date`} className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Start date</label>
                                <input id={`${fieldId}-start-date`} type="date" value={startDate} disabled={saving} max={dueDate || undefined} onChange={async event => {
                                    const date = event.target.value;
                                    const error = scheduleDateError(date, dueDate);
                                    if (error) { setSaveError(error); return; }
                                    const previous = startDate;
                                    setStartDate(date);
                                    if (!await save({ startDate: startDateForDay(date, task.startDate) })) setStartDate(previous);
                                }} className="w-full rounded-lg border border-border bg-muted/30 p-2 text-sm focus-visible:ring-2 focus-visible:ring-ring" />
                            </div>
                            <div className="space-y-2">
                                <label htmlFor={`${fieldId}-estimate-hours`} className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Estimate (hours)</label>
                                <input id={`${fieldId}-estimate-hours`} type="number" min="0" step="any" value={estimate} disabled={saving} placeholder="No estimate" onChange={event => setEstimate(event.target.value)} onBlur={async () => {
                                    const parsed = estimateFromInput(estimate);
                                    if (parsed.error) { setSaveError(parsed.error); return; }
                                    if (parsed.value !== (task.estimatedHours ?? null)) await save({ estimatedHours: parsed.value });
                                }} className="w-full rounded-lg border border-border bg-muted/30 p-2 text-sm focus-visible:ring-2 focus-visible:ring-ring" />
                            </div>
                        </div>

                        {/* Due Date */}
                        <div className="space-y-2">
                            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground" htmlFor={`${fieldId}-due-date`}>Due Date</label>
                            <div className="flex gap-2 mb-2">
                                {[{ label: 'Today', offset: 0 }, { label: 'Tomorrow', offset: 1 }, { label: 'Next Week', offset: 7 }].map(({ label, offset }) => (
                                    <button
                                        key={label}
                                        disabled={saving}
                                        onClick={() => setQuickDate(offset)}
                                        className="px-3 py-1.5 rounded-lg border border-border text-xs hover:bg-muted transition-colors flex items-center gap-1.5"
                                    >
                                        <Calendar className="h-3 w-3" /> {label}
                                    </button>
                                ))}
                            </div>
                            <input
                                type="date"
                                id={`${fieldId}-due-date`}
                                min={startDate || undefined}
                                disabled={saving}
                                value={dueDate}
                                onChange={e => handleDueDateChange(e.target.value)}
                                className="w-full bg-muted/30 border border-border rounded-lg p-2 text-sm focus:ring-1 focus:ring-primary focus:border-primary"
                            />
                        </div>

                        {/* Assignees */}
                        {orgMembers.length > 0 && (
                            <div className="space-y-2">
                                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                                    <UserCircle2 className="h-3 w-3" /> Assigned To
                                </label>
                                <div className="flex flex-wrap gap-2">
                                    {orgMembers.map(m => {
                                        const selected = assigneeIds.includes(m.id);
                                        return (
                                            <button
                                                key={m.id}
                                                type="button"
                                                disabled={saving}
                                                onClick={() => handleAssigneeToggle(m.id)}
                                                className={cn(
                                                    'px-3 py-1.5 rounded-full text-xs border transition-all',
                                                    selected
                                                        ? 'bg-primary/15 border-primary text-primary font-semibold'
                                                        : 'border-border hover:bg-muted text-muted-foreground hover:text-foreground',
                                                )}
                                            >
                                                {memberChipLabel(m.name)}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Tags */}
                        <div className="space-y-2">
                            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1"><Tag className="h-3 w-3" /> Tags</label>
                            <div className="flex flex-wrap gap-2 items-center">
                                {tags.map(tag => (
                                    <button
                                        key={tag}
                                        onClick={() => handleRemoveTag(tag)}
                                        className="px-2 py-1 rounded bg-yellow-500/10 text-yellow-600 text-[10px] border border-yellow-500/20 font-bold uppercase tracking-tight hover:bg-destructive/10 hover:text-destructive hover:border-destructive/20 transition-colors group"
                                        title="Click to remove"
                                    >
                                        {tag} <span className="opacity-0 group-hover:opacity-100">×</span>
                                    </button>
                                ))}
                                <div className="flex items-center gap-1">
                                    <input
                                        type="text"
                                        value={newTag}
                                        onChange={e => setNewTag(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && handleAddTag()}
                                        placeholder="Add tag…"
                                        className="text-[11px] bg-muted/40 border border-dashed border-border rounded px-2 py-1 w-24 focus:outline-none focus:ring-1 focus:ring-primary"
                                    />
                                    {newTag && (
                                        <button onClick={handleAddTag} className="text-[10px] text-primary hover:underline">Add</button>
                                    )}
                                </div>
                            </div>
                        </div>

                        {task.clientId && <TaskApprovalsPanel taskId={task.id} taskTitle={task.title} clientId={task.clientId} clientName={task.clientName} organizationId={task.organizationId} />}

                        {/* Subtasks */}
                        <div className="space-y-2">
                            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                                <CheckSquare className="h-3 w-3" /> Subtasks
                                <SubtaskProgressText progress={subtaskProgressView} className="ml-1 font-normal normal-case tracking-normal text-muted-foreground" />
                            </label>
                            {subtasks.length > 0 && (
                                <p className="text-[11px] leading-relaxed text-muted-foreground">These chores stay under this task and do not each need a plan row.</p>
                            )}
                            <div className="space-y-2">
                                {subtasks.map(sub => (
                                    <div key={sub.id} className="flex items-center gap-3 group">
                                        <button
                                            type="button"
                                            role="checkbox"
                                            aria-checked={sub.status === 'done'}
                                            aria-label={sub.status === 'done' ? `Mark "${sub.title}" not done` : `Mark "${sub.title}" done`}
                                            onClick={() => { void handleSubtaskToggle(sub); }}
                                            onKeyDown={event => {
                                                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
                                            }}
                                            className={cn(
                                                'flex h-4 w-4 shrink-0 items-center justify-center rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                                                sub.status === 'done' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-transparent',
                                            )}
                                        >
                                            {sub.status === 'done' && <Check className="h-3 w-3" strokeWidth={3} />}
                                        </button>
                                        <div className="min-w-0 flex-1">
                                            <span className={cn(
                                                "text-sm",
                                                sub.status === 'done' && "line-through text-muted-foreground"
                                            )}>
                                                {sub.title}
                                            </span>
                                            <LiveUrlControl
                                                url={sub.publishedUrl}
                                                category={sub.category ?? category}
                                                onSave={async raw => {
                                                    const saved = await saveLiveUrl(sub.id, raw);
                                                    if (typeof saved === 'string') return saved;
                                                    setSubtasks(prev => prev.map(item => item.id === sub.id ? saved : item));
                                                    return null;
                                                }}
                                            />
                                        </div>
                                    </div>
                                ))}
                                <div className="flex items-center gap-2 mt-2">
                                    <input
                                        type="text"
                                        value={newSubtaskTitle}
                                        onChange={e => setNewSubtaskTitle(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && handleAddSubtask()}
                                        placeholder="Add subtask…"
                                        className="text-sm bg-muted/30 border border-dashed border-border rounded-lg px-3 py-1.5 flex-1 focus:outline-none focus:ring-1 focus:ring-primary placeholder:text-muted-foreground/50"
                                    />
                                    {newSubtaskTitle && (
                                        <button
                                            onClick={handleAddSubtask}
                                            disabled={addingSubtask}
                                            className="p-1.5 bg-primary/10 text-primary rounded-lg hover:bg-primary/20 transition-colors disabled:opacity-50"
                                        >
                                            <Plus className="h-4 w-4" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>

                        <TaskBasecampActions
                            key={task.id}
                            taskId={task.id}
                            todoId={linkedTodoId ?? basecampTodoIdFrom(task.basecampTodoId)}
                            active={isOpen}
                            topLevel={!task.parentTaskId}
                            hasClient={Boolean(task.clientId)}
                            send={!hideBasecampSend && basecampTodoTarget && !(task.basecampTodoId || linkedTodoId) ? {
                                pending: pushingTodo,
                                run: () => void handlePushTodo(),
                                error: todoPushOutcome && todoPushOutcome !== 'pushed' ? PUSH_OUTCOME_MESSAGE[todoPushOutcome] : undefined,
                                note: subtaskNestNote,
                            } : undefined}
                            onSynced={async link => {
                                const current = taskRef.current;
                                if (current?.id !== task.id) return;
                                if (link) {
                                    setSavedTodoLink({ taskId: task.id, todoId: link.todoId });
                                    onUpdateRef.current?.(taskWithBasecampLink(current, {
                                        basecampTodoId: link.todoId,
                                        basecampProjectId: link.projectId,
                                    }));
                                }
                                await loadTaskData();
                            }}
                        />

                        {/* Time Log */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                                    <Clock className="h-3 w-3" /> Time Logged
                                </label>
                                <button
                                    onClick={() => {
                                        setShowLogForm(v => !v);
                                        setLogHours('');
                                        setLogStart('');
                                        setLogFinish('');
                                        setLogNote('');
                                        setLogFormError('');
                                        const defaults = manualTimeDefaults();
                                        setLogBillable(defaults.billable);
                                        setLogCountsTowardBudget(defaults.countsTowardBudget);
                                        setLogSendOverride(undefined);
                                        setLogDate(localDateKey());
                                    }}
                                    className="flex items-center gap-1 text-[10px] text-primary hover:underline"
                                >
                                    <PenLine className="h-3 w-3" /> Log time manually
                                </button>
                            </div>
                            {(subtasks.length > 0 || timeTrackingTaskId(task) !== task.id) && (
                                <p className="text-[11px] leading-relaxed text-muted-foreground">{PILLAR_TIME_BEHAVIOR}</p>
                            )}

                            {(() => {
                                const prompt = openBotTimerPrompt(timeLogs, openBotTimersOnDoneTask(task.status, timeLogs));
                                return prompt ? (
                                    <p
                                        role="status"
                                        data-open-bot-timer
                                        className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground"
                                    >
                                        {prompt}{' '}
                                        <a href="/timesheets" className="font-medium text-primary hover:underline">Open Timesheets</a>
                                    </p>
                                ) : null;
                            })()}

                            {/* Summary */}
                            {loggedHours > 0 || timeLogs.length > 0 ? (
                                <div className="space-y-2">
                                    {loggedHours > 0 && (
                                        <div className="flex items-center gap-3 p-3 rounded-xl bg-muted/30 border border-border">
                                            <Clock className="h-5 w-5 text-muted-foreground" />
                                            <p className="text-sm font-semibold">{formatLoggedTotal(loggedHours)}</p>
                                        </div>
                                    )}
                                    {timeLogs.slice(0, 5).map(log => (
                                        <TaskTimeLogRow
                                            key={log.id}
                                            log={log}
                                            loggerName={orgMembers.find(m => m.id === log.userId)?.name}
                                            retrying={retryingLogId === log.id}
                                            onRetryBasecamp={handleRetryBasecamp}
                                            onEdit={canEditTimeLog({
                                                role,
                                                currentUserId: userId,
                                                entry: { userId: log.userId, isBot: Boolean(log.botKeyId), status: log.status },
                                            }) ? () => setEditingLog(log) : undefined}
                                            basecampAvailable={basecampAvailable}
                                            syncNotice={syncNotices[log.id]}
                                        />
                                    ))}
                                    {timeLogs.length > 5 && (
                                        <p className="text-[11px] text-muted-foreground">
                                            Showing the 5 most recent of {timeLogs.length} entries.
                                        </p>
                                    )}
                                </div>
                            ) : !showLogForm ? (
                                <div className="border border-dashed border-border rounded-xl py-6 flex flex-col items-center justify-center text-muted-foreground gap-2">
                                    <Clock className="h-6 w-6 opacity-20" />
                                    <p className="text-xs italic">No time logged yet</p>
                                </div>
                            ) : null}

                            {/* Manual entry form */}
                            {showLogForm && (
                                <div className="border border-border rounded-xl p-4 space-y-3 bg-muted/20">
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label htmlFor="task-log-start" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Start time</label>
                                            <input
                                                id="task-log-start"
                                                type="time"
                                                step={60}
                                                value={logStart}
                                                onChange={e => { setLogStart(e.target.value); setLogFormError(''); }}
                                                className="w-full text-sm bg-background border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="task-log-finish" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Finish time</label>
                                            <input
                                                id="task-log-finish"
                                                type="time"
                                                step={60}
                                                value={logFinish}
                                                onChange={e => { setLogFinish(e.target.value); setLogFormError(''); }}
                                                className="w-full text-sm bg-background border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
                                            />
                                        </div>
                                    </div>
                                    <p className="text-[11px] text-muted-foreground">Optional. Both times place this work on the planner. Leave them blank to record hours only.</p>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <label htmlFor="task-log-hours" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Hours</label>
                                            <input
                                                id="task-log-hours"
                                                type="number"
                                                min="0.01"
                                                step="0.01"
                                                placeholder="e.g. 1.5"
                                                value={hoursValue}
                                                readOnly={hoursLocked}
                                                onChange={e => setLogHours(e.target.value)}
                                                className="w-full text-sm bg-background border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary read-only:bg-muted/40"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label htmlFor="task-log-date" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Date</label>
                                            <input
                                                id="task-log-date"
                                                type="date"
                                                value={logDate}
                                                onChange={e => setLogDate(e.target.value)}
                                                className="w-full text-sm bg-background border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-1">
                                        <label htmlFor="task-log-note" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Note (optional)</label>
                                        <input
                                            id="task-log-note"
                                            type="text"
                                            placeholder="What did you work on?"
                                            value={logNote}
                                            onChange={e => setLogNote(e.target.value)}
                                            className="w-full text-sm bg-background border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
                                        />
                                    </div>
                                    <div className="space-y-3">
                                        <ReviewToggle
                                            checked={logBillable}
                                            label="Billable"
                                            onChange={setLogBillable}
                                        />
                                        <ReviewToggle
                                            checked={Boolean(task.clientId) && logCountsTowardBudget}
                                            disabled={!task.clientId}
                                            label="Counts toward SEO hours"
                                            hint={task.clientId
                                                ? "Adds this time to the client's monthly SEO-hour usage."
                                                : 'Internal work never consumes a client\u2019s SEO hours.'}
                                            onChange={setLogCountsTowardBudget}
                                        />
                                        <ReviewToggle
                                            checked={manualTimeWrite({
                                                billable: logBillable,
                                                countsTowardBudget: logCountsTowardBudget,
                                                sendOverride: logSendOverride,
                                            }, { clientId: task.clientId, basecampEligible: basecampAvailable }).syncToBasecamp}
                                            disabled={!basecampAvailable}
                                            label="Send to Basecamp"
                                            hint={basecampSendHint({
                                                clientId: task.clientId,
                                                checking: false,
                                                eligible: basecampAvailable,
                                            })}
                                            onChange={setLogSendOverride}
                                        />
                                    </div>
                                    {(manualPlacement.error || logFormError) && (
                                        <p className="text-[11px] text-destructive">{manualPlacement.error || logFormError}</p>
                                    )}
                                    <div className="flex items-center gap-2 justify-end">
                                        <button
                                            onClick={() => setShowLogForm(false)}
                                            className="text-xs text-muted-foreground hover:text-foreground"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            disabled={!hoursOk || Boolean(manualPlacement.error) || submittingLog || !task.clientId}
                                            onClick={async () => {
                                                if (!task.clientId || !organization || manualPlacement.error || !hoursOk) return;
                                                setSubmittingLog(true);
                                                setLogFormError('');
                                                const currentMember = memberships.find(m => m.organizationId === organization.id);
                                                let eligible = basecampAvailable;
                                                if (!eligible) {
                                                    try {
                                                        eligible = await getClientTimesheetSyncEnabled(task.clientId);
                                                    } catch {
                                                        eligible = true;
                                                    }
                                                }
                                                const saved = manualTimeWrite({
                                                    billable: logBillable,
                                                    countsTowardBudget: logCountsTowardBudget,
                                                    sendOverride: logSendOverride,
                                                }, { clientId: task.clientId, basecampEligible: eligible });
                                                const result = await saveTimeLog({
                                                    organizationId: organization.id,
                                                    clientId: task.clientId,
                                                    taskId: timeTrackingTaskId(task),
                                                    userId: currentUserId ?? currentMember?.userId,
                                                    hours: manualPlacement.window?.hours ?? parseFloat(hoursValue),
                                                    date: logDate,
                                                    description: logNote || undefined,
                                                    billable: saved.billable,
                                                    countsTowardBudget: saved.countsTowardBudget,
                                                }, {
                                                    syncToBasecamp: saved.syncToBasecamp,
                                                    waitForBasecampSync: saved.syncToBasecamp,
                                                    workedWindow: manualPlacement.window,
                                                });
                                                if (result.success) {
                                                    const notice = basecampSyncNotice(result.basecampSync);
                                                    if (notice && result.data) rememberSyncNotice(result.data.id, notice);
                                                    void loadTaskData();
                                                    if (result.segmentWarning) {
                                                        setLogFormError(result.segmentWarning);
                                                    } else {
                                                        setShowLogForm(false);
                                                        setLogHours('');
                                                        setLogStart('');
                                                        setLogFinish('');
                                                        setLogNote('');
                                                    }
                                                } else {
                                                    setLogFormError(result.error || 'Could not save this entry.');
                                                }
                                                setSubmittingLog(false);
                                            }}
                                            className="px-3 py-1.5 text-xs font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 transition-colors"
                                        >
                                            {submittingLog ? 'Saving…' : 'Save Entry'}
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Comments */}
                        <div className="space-y-3">
                            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                                <MessageSquare className="h-3 w-3" /> Comments
                                {comments.length > 0 && <span className="ml-1 text-muted-foreground">({comments.length})</span>}
                            </label>

                            {/* Existing comments */}
                            {comments.length > 0 && (
                                <div className="space-y-4">
                                    {comments.map(c => {
                                        const { label, initials } = commentAuthor(c, orgMembers);
                                        return (
                                            <div key={c.id} className="flex gap-3">
                                                <div className="h-7 w-7 rounded-full bg-primary/20 flex items-center justify-center text-[10px] font-bold text-primary shrink-0">
                                                    {initials}
                                                </div>
                                                <div className="flex-1">
                                                    <div className="flex items-center gap-2 mb-1">
                                                        <span className="text-xs font-bold">{label}</span>
                                                        <span className="text-[10px] text-muted-foreground">
                                                            {new Date(c.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                                        </span>
                                                    </div>
                                                    <p className="text-xs text-foreground whitespace-pre-wrap">{c.body}</p>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {/* New comment */}
                            <div className="bg-muted/30 border border-border rounded-lg p-3">
                                <textarea
                                    className="w-full bg-transparent border-none text-sm p-0 focus:ring-0 resize-none min-h-[60px] placeholder:text-muted-foreground"
                                    placeholder="Add a comment…"
                                    value={newComment}
                                    onChange={e => setNewComment(e.target.value)}
                                    onKeyDown={e => {
                                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handlePostComment();
                                    }}
                                />
                                <div className="flex items-center justify-between mt-2">
                                    <span className="text-[10px] text-muted-foreground">⌘+Enter to post</span>
                                    <button
                                        onClick={handlePostComment}
                                        disabled={!newComment.trim() || postingComment}
                                        className="px-3 py-1 bg-primary text-primary-foreground text-xs font-bold rounded hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground transition-colors"
                                    >
                                        {postingComment ? 'Posting…' : 'Post Comment'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    {showCompletion && (
                        <TaskCompletionDrawer
                            task={task}
                            trackedHours={loggedHours}
                            hasOpenAttempt={Boolean(openAttempt)}
                            isLoadingTime={loadingTaskTime}
                            isSubmitting={completing}
                            error={completionError}
                            onClose={() => {
                                setShowCompletion(false);
                                setCompletionError(null);
                            }}
                            onComplete={minutes => void completeTask(minutes)}
                            onStopAndReview={() => void stopAndComplete()}
                        />
                    )}
                </div>
    );

    return (
        <>
            {!embedded && <div data-ops-shade="" className={cn("fixed inset-0 z-[110] bg-background/80 backdrop-blur-sm transition-opacity duration-300", isOpen ? "opacity-100" : "opacity-0 pointer-events-none")} onClick={closePanel} />}

            {/* Keep the slide-over shell mounted for its transition. */}
            <div
                data-ops-drawer={embedded ? undefined : "task"} inert={!embedded && !isOpen}
                className={cn(
                    embedded ? "h-full min-h-0 w-full bg-card" : "fixed inset-y-0 right-0 z-[120] w-full max-w-xl bg-card border-l border-border shadow-2xl transition-transform duration-300 ease-in-out",
                    !embedded && (isOpen ? "translate-x-0" : "translate-x-full")
                )}
            >
                {!embedded && isOpen ? (
                    <ModalFocusScope label="Task details" onEscape={closePanel}>{panel}</ModalFocusScope>
                ) : panel}
            </div>

            {isOpen && editingLog && (
                <EditTimeLogSheet
                    key={editingLog.id}
                    log={editingLog}
                    onClose={() => setEditingLog(null)}
                    onSaved={saved => {
                        rememberSyncNotice(saved.id, saved.basecampSyncError ?? null);
                        setEditingLog(null);
                        void loadTaskData();
                    }}
                />
            )}

            {completionReviewAttemptId && (
                <StopConfirmSheet
                    attemptId={completionReviewAttemptId}
                    defaultMarkTaskComplete
                    completedAt={chosenCompletedAt}
                    onClose={() => void finishStopReview()}
                />
            )}
        </>
    );
}
