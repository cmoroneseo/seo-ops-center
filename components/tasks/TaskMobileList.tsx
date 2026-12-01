'use client';

import type { Task, TaskStatus } from '@/lib/types';
import { cn } from '@/lib/utils';

const STATUS_LABEL: Record<TaskStatus, string> = {
    todo: 'To do',
    in_progress: 'In progress',
    done: 'Done',
};

/** Date-only labels stay stable regardless of the viewer's timezone. */
export function formatTaskDueDate(dueDate: string | null | undefined): string {
    if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return 'No date';
    const [year, month, day] = dueDate.split('-').map(Number);
    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function TaskMobileList({
    tasks,
    onTaskClick,
    showClient = false,
    today,
}: {
    tasks: Task[];
    onTaskClick: (task: Task) => void;
    showClient?: boolean;
    today: string;
}) {
    if (tasks.length === 0) return null;

    return (
        <ul className="space-y-2 sm:hidden">
            {tasks.map(task => {
                const overdue = task.status !== 'done' && !!task.dueDate && task.dueDate < today;
                return (
                    <li key={task.id}>
                        <button
                            type="button"
                            onClick={() => onTaskClick(task)}
                            className="flex w-full min-w-0 flex-col gap-2 rounded-xl border border-border/50 bg-card p-3 text-left"
                        >
                            <span className={cn(
                                'min-w-0 max-w-full break-words font-medium text-foreground',
                                task.status === 'done' && 'text-muted-foreground line-through',
                            )}>
                                {task.title}
                            </span>
                            {showClient && (
                                <span className="text-xs text-muted-foreground">{task.clientName || 'No client'}</span>
                            )}
                            <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                                <span>
                                    <span className="text-muted-foreground">Status </span>
                                    <span className={cn(
                                        'font-medium',
                                        task.status === 'done' && 'text-green-600',
                                        task.status === 'in_progress' && 'text-orange-600',
                                    )}>
                                        {STATUS_LABEL[task.status]}
                                    </span>
                                </span>
                                <span className={overdue ? 'font-medium text-red-500' : undefined}>
                                    <span className="font-normal text-muted-foreground">Due </span>
                                    {formatTaskDueDate(task.dueDate)}
                                    {overdue && <span className="ml-1">Overdue</span>}
                                </span>
                            </span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}
