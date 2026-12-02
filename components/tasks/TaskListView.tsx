'use client';

import { Task } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Play, Pause, ChevronDown, ChevronRight, Calendar, MoreVertical, Check } from 'lucide-react';
import { Fragment, useState, useEffect } from 'react';
import { planRowTimerLabel, planRowTimerView } from '@/lib/seo-plan/row-timer';
import { useTaskTimerClick } from './use-task-timer-click';
import { useOrganization } from '@/components/providers/organization-provider';
import { getOrganizationMembers } from '@/lib/supabase/organizations';
import { updateTask } from '@/lib/supabase/tasks';
import { defaultExpandedClientGroups } from '@/lib/tasks/default-expanded-client-groups';
import { parseLiveUrlInput } from '@/lib/tasks/live-url';
import { taskDescriptionText } from '@/lib/tasks/description';
import { mergeSavedTask } from '@/lib/tasks/merge-saved-task';
import { listedSubtaskProgress } from '@/lib/tasks/subtask-progress';
import { LiveUrlControl } from './LiveUrlControl';
import { SubtaskProgressText } from './SubtaskProgressText';
import { TaskMobileList } from './TaskMobileList';

interface TaskListViewProps {
    tasks: Task[];
    onTaskClick: (task: Task) => void;
    onTaskUpdated?: (task: Task) => void;
    /** @deprecated — timer is now handled internally via useTimer */
    onToggleTimer?: (taskId: string) => void;
}

export function TaskListView({ tasks, onTaskClick, onTaskUpdated }: TaskListViewProps) {
    const { pendingTaskId, notice, onTimer, runningTimer, pausedTimers, getElapsedSeconds } = useTaskTimerClick();
    const { organization } = useOrganization();
    const [memberMap, setMemberMap] = useState<Record<string, string>>({});

    useEffect(() => {
        if (!organization?.id) return;
        getOrganizationMembers(organization.id).then(members => {
            const map: Record<string, string> = {};
            members.forEach(m => {
                map[m.userId] = (m.user as any)?.fullName || (m.user as any)?.email || 'Team';
            });
            setMemberMap(map);
        }).catch(() => {});
    }, [organization?.id]);
    const [expandedSelection, setExpandedSelection] = useState<Set<string> | null>(null);

    const groupedTasks = tasks.reduce((acc, task) => {
        const key = task.clientName || 'General';
        if (!acc[key]) acc[key] = [];
        acc[key].push(task);
        return acc;
    }, {} as Record<string, Task[]>);

    const groupNames = Object.keys(groupedTasks);
    const expandedClients = expandedSelection ?? defaultExpandedClientGroups(groupNames);

    const toggleClient = (clientName: string) => {
        setExpandedSelection(prev => {
            const next = new Set(prev ?? defaultExpandedClientGroups(groupNames));
            if (next.has(clientName)) next.delete(clientName);
            else next.add(clientName);
            return next;
        });
    };

    const handleTimerClick = async (e: React.MouseEvent, task: Task) => {
        e.stopPropagation();
        await onTimer({
            id: task.id,
            title: task.title,
            clientId: task.clientId,
            projectId: task.projectId,
            clientName: task.clientName,
        });
    };

    const today = new Date().toISOString().slice(0, 10);

    return (
        <div className="min-w-0">
            {notice && <p role="status" data-task-timer-notice className="mb-2 rounded-xl border border-border px-4 py-2 text-sm text-muted-foreground">{notice}</p>}
            {tasks.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-16 text-center text-sm italic text-muted-foreground sm:hidden">
                    No tasks found
                </p>
            ) : (
                <TaskMobileList tasks={tasks} onTaskClick={onTaskClick} showClient today={today} />
            )}
            <div className="hidden overflow-hidden rounded-xl border border-border/50 bg-card sm:block">
            {groupNames.length > 0 && (
                <div className="flex justify-end gap-1 border-b border-border/50 px-3 py-1">
                    <button
                        type="button"
                        className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                        onClick={() => setExpandedSelection(new Set(groupNames))}
                    >
                        Expand all
                    </button>
                    <button
                        type="button"
                        className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                        onClick={() => setExpandedSelection(new Set())}
                    >
                        Collapse all
                    </button>
                </div>
            )}
            <div className="overflow-x-auto">
                <table className="w-full table-fixed text-sm text-left">
                    <thead className="bg-muted/50 text-[10px] font-bold uppercase tracking-wider text-muted-foreground border-b border-border">
                        <tr>
                            <th className="min-w-0 px-4 py-3 xl:w-1/3">Task</th>
                            <th className="px-4 py-3">Tags</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3">Due Date</th>
                            <th className="px-4 py-3 text-center">Assignees</th>
                            <th className="px-2 py-3 w-28"></th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                        {Object.entries(groupedTasks).map(([clientName, clientTasks]) => (
                            <Fragment key={clientName}>
                                <tr
                                    className="bg-muted/30 cursor-pointer hover:bg-muted/50 transition-colors"
                                    onClick={() => toggleClient(clientName)}
                                >
                                    <td colSpan={6} className="px-4 py-2">
                                        <div className="flex items-center gap-2">
                                            {expandedClients.has(clientName)
                                                ? <ChevronDown className="h-4 w-4" />
                                                : <ChevronRight className="h-4 w-4" />}
                                            <span className="font-bold text-foreground">{clientName}</span>
                                            <span className="text-xs text-muted-foreground font-normal ml-2">{clientTasks.length} task{clientTasks.length !== 1 ? 's' : ''}</span>
                                        </div>
                                    </td>
                                </tr>
                                {expandedClients.has(clientName) && clientTasks.map((task) => {
                                    const timer = planRowTimerView(task.id, runningTimer, pausedTimers, getElapsedSeconds);
                                    const timerPending = pendingTaskId === task.id;
                                    const isDone = task.status === 'done';
                                    const isOverdue = task.dueDate && task.dueDate < today && !isDone;
                                    const assignees = task.assigneeIds ?? task.assignees ?? [];
                                    const canTimer = !!(task.clientId || task.projectId);

                                    return (
                                        <tr
                                            key={task.id}
                                            className={cn(
                                                "group hover:bg-muted/20 transition-colors cursor-pointer border-b border-border/10 last:border-b-0",
                                                isOverdue && "bg-red-500/5"
                                            )}
                                            onClick={() => onTaskClick(task)}
                                        >
                                            <td className="min-w-0 px-4 py-4">
                                                <div className="flex items-center gap-4">
                                                    <span
                                                        role="img"
                                                        aria-label={isDone ? 'Done' : 'Not done'}
                                                        className={cn(
                                                            "inline-flex h-4 w-4 shrink-0 cursor-default items-center justify-center rounded-full",
                                                            isDone ? "bg-green-600 text-white" : "border border-muted-foreground"
                                                        )}
                                                    >
                                                        {isDone ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                                                    </span>
                                                    <div className="flex min-w-0 flex-col">
                                                        <span title={task.title} className={cn(
                                                            "min-w-0 truncate font-medium text-foreground",
                                                            isDone && "line-through text-muted-foreground"
                                                        )}>
                                                            {task.title}
                                                        </span>
                                                        {taskDescriptionText(task.description) && (
                                                            <span className="line-clamp-1 text-[11px] text-muted-foreground">{taskDescriptionText(task.description)}</span>
                                                        )}
                                                        {task.category && (
                                                            <span className="text-[10px] text-muted-foreground capitalize">{task.category}</span>
                                                        )}
                                                        <SubtaskProgressText progress={listedSubtaskProgress(task)} className="text-[10px] text-muted-foreground" />
                                                        <LiveUrlControl
                                                            url={task.publishedUrl}
                                                            category={task.category}
                                                            onSave={async raw => {
                                                                const parsed = parseLiveUrlInput(raw);
                                                                if (!parsed.ok) return parsed.error;
                                                                const result = await updateTask(task.id, { publishedUrl: parsed.publishedUrl });
                                                                if (!result.success || !result.data) return result.error || 'Could not save that link.';
                                                                onTaskUpdated?.(mergeSavedTask(task, result.data));
                                                                return null;
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-4 py-4">
                                                <div className="flex flex-wrap gap-1">
                                                    {task.tags.map(tag => (
                                                        <span key={tag} className="px-2 py-0.5 rounded bg-muted text-[10px] text-muted-foreground font-medium">{tag}</span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-4 py-4">
                                                <span className={cn(
                                                    "px-2 py-0.5 rounded text-[10px] font-bold capitalize",
                                                    task.status === 'done' ? "bg-green-500/10 text-green-500" :
                                                    task.status === 'in_progress' ? "bg-orange-500/10 text-orange-500" :
                                                    "bg-muted text-muted-foreground"
                                                )}>
                                                    {task.status.replace('_', ' ')}
                                                </span>
                                                {task.blockedReason?.trim() && (
                                                    <span className="ml-1 px-2 py-0.5 rounded text-[10px] font-bold bg-muted text-foreground">
                                                        Blocked
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-4">
                                                {task.dueDate ? (() => {
                                                    const d = new Date(task.dueDate + 'T00:00:00');
                                                    const valid = !isNaN(d.getTime());
                                                    return valid ? (
                                                        <div className={cn(
                                                            "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs",
                                                            isOverdue ? "text-red-500 font-medium" : "text-muted-foreground"
                                                        )}>
                                                            <Calendar className="h-3 w-3" />
                                                            {d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                                                            {isOverdue && <span className="text-[9px] font-bold">OVERDUE</span>}
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs text-muted-foreground/40 italic">No date</span>
                                                    );
                                                })() : (
                                                    <span className="text-xs text-muted-foreground/40 italic">No date</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-4">
                                                <div className="flex items-center justify-center -space-x-1">
                                                    {assignees.length === 0 ? (
                                                        <span className="text-[10px] text-muted-foreground/50 italic">—</span>
                                                    ) : (
                                                        assignees.slice(0, 3).map((assigneeId, i) => {
                                                            const name = memberMap[assigneeId] ?? assigneeId;
                                                            const initial = name.charAt(0).toUpperCase();
                                                            return (
                                                                <div
                                                                    key={i}
                                                                    className="w-6 h-6 rounded-full border-2 border-card bg-primary/20 flex items-center justify-center text-[8px] font-bold text-primary"
                                                                    title={name}
                                                                >
                                                                    {initial}
                                                                </div>
                                                            );
                                                        })
                                                    )}
                                                    {assignees.length > 3 && (
                                                        <div className="w-6 h-6 rounded-full border-2 border-card bg-muted flex items-center justify-center text-[8px] font-bold text-muted-foreground">
                                                            +{assignees.length - 3}
                                                        </div>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-2 py-4">
                                                <div className="flex items-center gap-2">
                                                    {canTimer && (
                                                        <button
                                                            type="button"
                                                            disabled={timerPending || timer.phase === 'reviewing'}
                                                            aria-busy={timerPending || undefined}
                                                            aria-label={timerPending ? `Starting timer for ${task.title}` : planRowTimerLabel(timer.phase, task.title)}
                                                            data-task-timer={timerPending ? 'pending' : timer.phase}
                                                            className={cn(
                                                                "inline-flex items-center gap-1 rounded-full p-1.5 text-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-70",
                                                                timer.phase === 'running'
                                                                    ? "bg-[#ec4899]/15 text-[#ec4899]"
                                                                    : timer.phase === 'paused'
                                                                        ? "bg-amber-500/15 text-amber-500"
                                                                        : "text-muted-foreground hover:bg-muted"
                                                            )}
                                                            onClick={(e) => void handleTimerClick(e, task)}
                                                        >
                                                            {timerPending
                                                                ? 'Starting…'
                                                                : timer.phase === 'running'
                                                                    ? <Pause className="h-3 w-3 fill-current" />
                                                                    : timer.phase === 'paused'
                                                                        ? 'Resume'
                                                                        : <Play className="h-3 w-3 fill-current" />}
                                                        </button>
                                                    )}
                                                    <button className="p-1.5 rounded-full hover:bg-muted text-muted-foreground opacity-0 group-hover:opacity-100 transition-all">
                                                        <MoreVertical className="h-4 w-4" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </Fragment>
                        ))}
                        {groupNames.length === 0 && (
                            <tr>
                                <td colSpan={6} className="px-4 py-16 text-center text-muted-foreground text-sm italic">
                                    No tasks found
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
            </div>
        </div>
    );
}
