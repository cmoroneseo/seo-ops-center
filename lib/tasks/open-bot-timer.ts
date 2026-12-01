import type { TaskStatus, TimerAttempt } from '../types.ts';

/**
 * Bot timers still open on a task that is already done.
 *
 * Completing a task never stops a timer. Only Carlos stops one, so the task
 * shows this as a prompt. Derived from task and log statuses; nothing is stored.
 */
export function openBotTimersOnDoneTask(
    taskStatus: TaskStatus | string | null | undefined,
    logs: readonly Pick<TimerAttempt, 'id' | 'status' | 'botKeyId'>[],
): string[] {
    if (taskStatus !== 'done') return [];
    return logs
        .filter(log => log.botKeyId && (log.status === 'paused' || log.status === 'in_progress'))
        .map(log => log.id);
}

/** The prompt for the task panel, or null when nothing is open. */
export function openBotTimerPrompt(
    logs: readonly Pick<TimerAttempt, 'id' | 'status'>[],
    openIds: readonly string[],
): string | null {
    const open = logs.filter(log => openIds.includes(log.id));
    if (open.length === 0) return null;
    if (open.length > 1) return `Task is done. ${open.length} bot timers are still open. Stop them?`;
    return open[0].status === 'in_progress'
        ? 'Task is done. Bot timer is still running. Stop it?'
        : 'Task is done. Bot timer is still paused. Stop it?';
}
