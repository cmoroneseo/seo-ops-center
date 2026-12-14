'use client';

import { TaskHub } from '@/components/approved/TaskHub';
import { ExperienceContext } from '@/components/dashboard/ExperienceContext';
import { matchingWork } from '@/lib/dashboard/work';
import { PackageCheck, Search } from 'lucide-react';
import { useContext, useState, useEffect } from 'react';
import { Plus, LayoutGrid, List, Calendar, X, LayoutTemplate, CheckCircle2 } from 'lucide-react';
import { TaskCard } from '@/components/tasks/TaskCard';
import { TaskListView } from '@/components/tasks/TaskListView';
import { TaskCalendarView } from '@/components/tasks/TaskCalendarView';
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal';
import { CreateTaskModal } from '@/components/tasks/CreateTaskModal';
import { useClients } from '@/lib/hooks/use-clients';
import { useSelectedClient } from '@/components/dashboard/use-selected-client';
import { TaskTemplateLibrary } from '@/components/tasks/TaskTemplateLibrary';
import { Task, TaskTemplate } from '@/lib/types';
import { mergeSavedTask } from '@/lib/tasks/merge-saved-task';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { MyTasksQueue } from '@/components/tasks/MyTasksQueue';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { createdTaskHiddenReason, filterTasks, groupMyTasks, localDateKey, matchesTaskClientFilter, myTasksSubtitle, resolveTaskFilter, taskFilterLabels, type TaskFilter } from '@/lib/tasks/my-tasks';
import { useSearchParams } from 'next/navigation';
import { useOrganization } from '@/components/providers/organization-provider';
import { getTasks } from '@/lib/supabase/tasks';
import { getOrganizationMembers } from '@/lib/supabase/organizations';
import { reconcileTaskQuerySelection } from '@/lib/planner/task-selection';

const columns = [
    { id: 'todo', title: 'To Do' },
    { id: 'in_progress', title: 'In Progress' },
    { id: 'done', title: 'Done' },
] as const;

export default function TasksPage() {
    const searchParams = useSearchParams();
    const [classic, setClassic] = useState(false);
    const [finish, setFinish] = useState(false);
    const pilot = useContext(ExperienceContext);
    const [search, setSearch] = useState('');
    const relatedId = pilot ? searchParams.get('deliverable') : null;
    const clientFilter = searchParams.get('client');
    const taskQuery = searchParams.get('task');
    const clearClientParams = new URLSearchParams(searchParams.toString());
    clearClientParams.delete('client');
    const { organization, isLoading: organizationLoading } = useOrganization();
    const { clients, isLoading: clientsLoading } = useClients({ statuses: ['Active', 'Onboarding'] });
    const { clientId: selectedClientId } = useSelectedClient();
    const selectedClient = clients.find(client => client.id === selectedClientId);
    const { userId, isLoading: memberLoading } = useCurrentMember();
    const [view, setView] = useState<'kanban' | 'list' | 'calendar'>('list');
    const [calendarCreateDate, setCalendarCreateDate] = useState<string | undefined>(undefined);
    const [isTemplateLibraryOpen, setIsTemplateLibraryOpen] = useState(false);
    const [templatePrefill, setTemplatePrefill] = useState<TaskTemplate | undefined>(undefined);
    const [selectedTask, setSelectedTask] = useState<Task | null>(null);
    const [isDetailOpen, setIsDetailOpen] = useState(false);
    const [draftClient, setDraftClient] = useState<string | null | undefined>();
    const defaultClient = draftClient === undefined
        ? (pilot && clientFilter ? clients.find(c => c.id === clientFilter) : selectedClient)
        : clients.find(c => c.id === draftClient);
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    useEffect(()=>{
        if(pilot && !clientsLoading && searchParams.get('create')==='1'){
            setIsCreateOpen(true);
            const url=new URL(window.location.href);
            url.searchParams.delete('create');
            window.history.replaceState(null,'',url);
        }
    },[pilot,clientsLoading,searchParams]);
    const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
    const [tasks, setTasks] = useState<Task[]>([]);
    const [taskError, setTaskError] = useState(false);
    const [retry, setRetry] = useState(0);
    const [loading, setLoading] = useState(true);
    const [loadedTasksOrganizationId, setLoadedTasksOrganizationId] = useState<string | null>(null);
    const filterMode = resolveTaskFilter(searchParams.get('filter'), searchParams.has('client'));
    const [memberMap, setMemberMap] = useState<Record<string, string>>({});

    useEffect(() => {
        if (!organization?.id) return;
        getOrganizationMembers(organization.id).then(members => {
            const map: Record<string, string> = {};
            members.forEach(m => { map[m.userId] = m.user?.fullName || m.user?.email || 'Team'; });
            setMemberMap(map);
        }).catch(() => {});
    }, [organization?.id]);

    useEffect(() => {
        const organizationId = organization?.id;
        let cancelled = false;
        if (!organizationId) {
            setTasks([]);
            setLoadedTasksOrganizationId(null);
            setLoading(false);
            return;
        }
        setLoading(true);
        setTaskError(false);
        void getTasks(organizationId, {
            deliverableId: relatedId || undefined,
            throwOnError: pilot,
        }).then(data => {
            if (cancelled) return;
            setTasks(data);
            setLoadedTasksOrganizationId(organizationId);
            setLoading(false);
        }).catch(() => {
            if (cancelled) return;
            setTasks([]);
            setLoadedTasksOrganizationId(null);
            setTaskError(true);
            setLoading(false);
        });
        return () => { cancelled = true; };
    }, [organization?.id, relatedId, pilot, retry]);

    useEffect(() => {
        const context = {
            tasks,
            taskId: taskQuery,
            organizationId: organization?.id ?? null,
            loadedOrganizationId: loadedTasksOrganizationId,
            loading,
        };
        setSelectedTask(current => reconcileTaskQuerySelection({
            ...context,
            selectedTask: current,
            isDetailOpen: false,
        }).selectedTask);
        setIsDetailOpen(current => reconcileTaskQuerySelection({
            ...context,
            selectedTask,
            isDetailOpen: current,
        }).isDetailOpen);
    }, [taskQuery, tasks, organization?.id, loadedTasksOrganizationId, loading, selectedTask]);

    const today = localDateKey();
    const isLoading = organizationLoading || loading ||
        loadedTasksOrganizationId !== (organization?.id ?? null) ||
        (filterMode === 'mine' && memberLoading);
    const scopedTasks = isLoading ? [] : tasks.filter(task => matchesTaskClientFilter(task, clientFilter));
    const results = pilot ? matchingWork(scopedTasks, relatedId, search) : scopedTasks;
    const filteredTasks = filterTasks(results, filterMode, today, userId);
    const groups = groupMyTasks(filterMode === 'mine' ? filteredTasks : [], today);
    const createdTask = createdTaskId
        ? tasks.find(task => task.id === createdTaskId && task.organizationId === organization?.id)
        : undefined;
    const createdTaskReason = createdTask
        ? createdTaskHiddenReason(createdTask, filterMode, today, userId, clientFilter)
        : null;
    const createdTaskMessage = createdTask ? `Task created.${createdTaskReason ? ` ${createdTaskReason}` : ''}` : '';
    const createdTaskParams = new URLSearchParams(searchParams.toString());
    if (createdTask) createdTaskParams.set('task', createdTask.id);

    const clearTaskQuery = () => {
        if (!taskQuery) return;
        const params = new URLSearchParams(searchParams.toString());
        params.delete('task');
        window.history.replaceState(null, '', params.size ? `/tasks?${params}` : '/tasks');
    };

    const handleTaskClick = (task: Task) => {
        clearTaskQuery();
        setSelectedTask(task);
        setIsDetailOpen(true);
    };

    const handleTaskUpdated = (updated: Task) => {
        setTasks(prev => prev.map(t => t.id === updated.id ? mergeSavedTask(t, updated) : t));
        setSelectedTask(current => current && current.id === updated.id ? mergeSavedTask(current, updated) : updated);
    };

    const handleTaskCreated = (created: Task) => {
        setSearch('');
        setTasks(prev => [created, ...prev]);
        setCreatedTaskId(created.id);
    };

    return (
        <>
        {pilot && !classic && !taskError && !isLoading ? <div className="approved">
          {createdTask && <p role="status">{createdTaskMessage} <button onClick={()=>handleTaskClick(createdTask)}>View task</button></p>}
          <TaskHub key={[organization?.id,userId,relatedId,searchParams.get('filter')].join(':')}
            tasks={tasks} clients={clients} members={memberMap} initial={searchParams.get('filter')}
            organizationId={organization?.id ?? ''} userId={userId ?? ''}
            open={(task, complete=false)=>{ setFinish(complete); handleTaskClick(task); }}
            updated={handleTaskUpdated} create={id=>{setDraftClient(id);setIsCreateOpen(true)}}
            classic={()=>{setView('calendar');setClassic(true)}} relatedId={relatedId} clientFilter={clientFilter}/>
        </div> : <div data-work={pilot ? "tasks" : undefined} className="mx-auto flex h-full min-w-0 w-full max-w-7xl flex-col space-y-6 overflow-x-hidden overflow-y-auto px-0 py-0 custom-scrollbar sm:p-6">
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                    <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{filterMode === 'mine' ? 'My Tasks' : 'Task List'}</h2>
                    <p className="text-muted-foreground text-sm">{taskError ? 'Tasks unavailable' : filterMode === 'mine' ? (isLoading ? 'Loading tasks…' : myTasksSubtitle(groups)) : 'View and manage team tasks.'}</p>
                    <span role="status" className="sr-only">{createdTaskMessage}</span>
                </div>
                <div className="flex max-w-full flex-wrap items-center gap-2">
                    {pilot && <button className="text-primary text-sm" onClick={()=>setClassic(false)}>Task management</button>}
                    {/* View toggle */}
                    <div className="flex shrink-0 items-center gap-1 rounded-lg bg-muted p-1">
                        <button
                            onClick={() => setView('kanban')}
                            aria-pressed={view === 'kanban'}
                            title="Kanban view"
                            className={cn(
                                "p-1.5 rounded-md transition-all",
                                view === 'kanban' ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <LayoutGrid className="h-4 w-4" />
                        </button>
                        <button
                            onClick={() => setView('list')}
                            aria-pressed={view === 'list'}
                            title="List view"
                            className={cn(
                                "p-1.5 rounded-md transition-all",
                                view === 'list' ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <List className="h-4 w-4" />
                        </button>
                        <button
                            onClick={() => setView('calendar')}
                            aria-pressed={view === 'calendar'}
                            title="Calendar view"
                            className={cn(
                                "p-1.5 rounded-md transition-all",
                                view === 'calendar' ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <Calendar className="h-4 w-4" />
                        </button>
                    </div>

                    {!relatedId && <>
                    {/* Templates */}
                    <button
                        onClick={() => setIsTemplateLibraryOpen(true)}
                        className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted sm:px-4"
                    >
                        <LayoutTemplate className="h-4 w-4" />
                        Templates
                    </button>

                    {/* New Task */}
                    <button
                        onClick={() => setIsCreateOpen(true)}
                        className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-primary px-3 py-2 text-sm font-bold text-primary-foreground shadow-lg shadow-primary/20 transition-colors hover:bg-primary/90 sm:px-4"
                    >
                        <Plus className="h-4 w-4 shrink-0" />
                        New Task
                    </button>
                    </>}
                </div>
            </div>

            {createdTask && (
                <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5 text-sm">
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
                    <p aria-hidden="true" className="min-w-0 flex-1">
                        <span className="font-medium">Task created.</span>
                        {createdTaskReason && <span className="text-muted-foreground"> {createdTaskReason}</span>}
                    </p>
                    <Link
                        href={`/tasks?${createdTaskParams}`}
                        scroll={false}
                        className="font-semibold text-primary underline underline-offset-2"
                    >
                        View task
                    </Link>
                    <button
                        type="button"
                        aria-label="Dismiss task creation confirmation"
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
                        onClick={() => setCreatedTaskId(null)}
                    >
                        <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>
            )}

            {pilot && <div className="ops-task-tools">
                <label>
                    <Search size={16} />
                    <input type="search" aria-label="Search tasks, clients or tags" placeholder="Search tasks, clients or tags" value={search} onChange={e => setSearch(e.target.value)} />
                </label>
                {relatedId && <Link href="/tasks?filter=all" aria-label="Clear linked deliverable filter">Linked tasks <X size={14}/></Link>}
                <Link href={relatedId ? '/deliverables?deliverable=' + encodeURIComponent(relatedId) : '/deliverables'}>
                    <PackageCheck size={16}/>{relatedId ? 'Open deliverable' : 'Deliverables'}
                </Link>
            </div>}
            <nav aria-label="Task filters" className="flex max-w-full shrink-0 flex-wrap gap-2">
                {(Object.keys(taskFilterLabels) as TaskFilter[]).map(filter => {
                    const params = new URLSearchParams(searchParams.toString());
                    params.set('filter', filter);
                    return (
                        <Link key={filter} href={`/tasks?${params}`} scroll={false}
                            aria-current={filterMode === filter ? 'true' : undefined}
                            className={cn("rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors",
                                filterMode === filter ? "border-primary bg-primary/10 text-primary" : "border-border bg-card hover:bg-muted")}
                        >
                            {pilot && filter === 'mine' ? 'My tasks' : taskFilterLabels[filter]}
                            {pilot && !isLoading && <span>{filterTasks(results, filter, today, userId).length}</span>}
                        </Link>
                    );
                })}
            </nav>

            {/* Active client filter chip */}
            {clientFilter && (
                <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-muted-foreground">Filtered by client:</span>
                    <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-primary/10 text-primary text-xs font-medium">
                        {clientFilter}
                        <Link href={clearClientParams.size ? `/tasks?${clearClientParams}` : '/tasks'} aria-label="Clear client filter" className="ml-1 hover:text-primary/70">
                            <X className="h-3 w-3" />
                        </Link>
                    </span>
                </div>
            )}

            <div className="min-h-0 min-w-0 flex-1">
                {taskError ? (
                    <div role="alert" className="ops-work-empty">
                        Tasks could not be loaded. <button onClick={() => setRetry(value => value + 1)}>Retry</button>
                    </div>
                ) : isLoading ? (
                    <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
                        Loading tasks...
                    </div>
                ) : pilot && !filteredTasks.length && (relatedId || search.trim()) ? (
                    <div className="ops-work-empty" role="status">
                        <p>{relatedId && !results.length && !search.trim() ? 'No tasks are linked to this deliverable.' : 'No tasks match this view.'}</p>
                        {search.trim() && <button onClick={() => setSearch('')}>Clear search</button>}
                        {filterMode !== 'all' && <Link href={'/tasks?filter=all' + (relatedId ? '&deliverable=' + encodeURIComponent(relatedId) : '')}>View all tasks</Link>}
                    </div>
                ) : view === 'calendar' ? (
                    <TaskCalendarView
                        tasks={filteredTasks}
                        onTaskClick={handleTaskClick}
                        onTaskUpdated={handleTaskUpdated}
                        onDateClick={relatedId ? undefined : (date) => {
                            setCalendarCreateDate(date);
                            setIsCreateOpen(true);
                        }}
                    />
                ) : view === 'kanban' ? (
                    <div data-work-board="" className="flex h-full min-w-0 max-w-full gap-6 overflow-x-auto pb-4 custom-scrollbar">
                        {columns.map((col) => (
                            <div data-lane={col.id} key={col.id} className="flex h-full w-80 shrink-0 flex-col rounded-xl border border-border/50 bg-card/50 p-4">
                                <div className="mb-4 flex items-center justify-between">
                                    <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">{col.title}</h3>
                                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                                        {filteredTasks.filter(t => t.status === col.id).length}
                                    </span>
                                </div>
                                <div className="flex flex-1 flex-col gap-3 overflow-y-auto pr-2 custom-scrollbar">
                                    {filteredTasks
                                        .filter((task) => task.status === col.id)
                                        .map((task) => (
                                            <div key={task.id} onClick={() => handleTaskClick(task)}>
                                                {pilot && <button className="sr-only focus:not-sr-only" onClick={event => { event.stopPropagation(); handleTaskClick(task); }}>Open {task.title}</button>}
                                                <TaskCard
                                                    showClient={pilot}
                                                    task={task}
                                                    clientId={task.clientId}
                                                    clientName={task.clientName}
                                                    memberMap={memberMap}
                                                />
                                            </div>
                                        ))}
                                    {filteredTasks.filter(t => t.status === col.id).length === 0 && (
                                        <div className="flex-1 flex items-center justify-center py-8 text-muted-foreground/40 text-xs italic">
                                            No tasks
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                ) : filterMode === 'mine' ? (
                    <MyTasksQueue groups={groups} onTaskClick={handleTaskClick} />
                ) : (
                    <TaskListView
                        tasks={filteredTasks}
                        onTaskClick={handleTaskClick}
                        onTaskUpdated={handleTaskUpdated}
                    />
                )}
            </div>

        </div>}
            <TaskDetailModal initialCompletion={finish}
                task={selectedTask}
                isOpen={isDetailOpen && selectedTask?.organizationId === organization?.id}
                onClose={() => { setFinish(false); clearTaskQuery(); setIsDetailOpen(false); }}
                onUpdate={handleTaskUpdated}
                onDelete={(id) => setTasks(prev => prev.filter(t => t.id !== id))}
                currentUserId={userId}
            />

            <CreateTaskModal
                isOpen={isCreateOpen}
                onClose={() => { setIsCreateOpen(false); setDraftClient(undefined); setCalendarCreateDate(undefined); setTemplatePrefill(undefined); }}
                onCreated={handleTaskCreated}
                organizationId={organization?.id ?? ''}
                currentUserId={userId}
                defaultDueDate={calendarCreateDate}
                templatePrefill={templatePrefill}
                clients={clients}
                defaultClientId={defaultClient?.id}
                defaultClientName={defaultClient?.clientName}
            />

            <TaskTemplateLibrary
                isOpen={isTemplateLibraryOpen}
                onClose={() => setIsTemplateLibraryOpen(false)}
                currentUserId={userId}
                onUseTemplate={(template) => {
                    setTemplatePrefill(template);
                    setIsTemplateLibraryOpen(false);
                    setIsCreateOpen(true);
                }}
            />
        </>
    );
}
