'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, ArrowUpRight, LockKeyhole, Plus, Pencil, Search } from 'lucide-react';
import { visibleTasks, type PilotTask } from '@/lib/dashboard/task-pilot';
import { isOverdueTask, localDateKey, resolveTaskFilter, taskFilterLabels } from '@/lib/tasks/my-tasks';
import { taskStatusLabel } from '@/lib/tasks/status-labels';

type Editor = {
    open: (client: string, id?: string) => void;
    pending: boolean;
    error: string;
    created: { id: string; title: string; clientId?: string } | null;
};

import { ClientWorkLinks } from './ClientWorkLinks';

type Props = {
    workLinks?: boolean;
    editor?: Editor;
    initialClient: string;
    userId: string;
    data: { tasks: PilotTask[]; clients: { id: string; name: string }[] } | null;
};

function TaskRow({ task, today, editor }: { editor?: Editor; task: PilotTask; today: string }) {
    const classic = new URLSearchParams({ task: task.id, filter: 'all' });
    if (task.clientId) classic.set('client', task.clientId);
    return (
        <li>
            <details>
                <summary>
                    <span><strong>{task.title}</strong><small>{task.clientName}</small></span>
                    <span className="rosterStatus" data-state={task.status}>{taskStatusLabel(task.status)}</span>
                    <span>{task.assignees.join(', ') || 'Unassigned'}
                        <small className={isOverdueTask(task, today) ? 'late' : undefined}>
                            {isOverdueTask(task, today) ? 'Overdue · ' : task.dueDate ? 'Due ' : ''}
                            {task.dueDate || 'No due date'}
                        </small>
                    </span>
                    <span className="taskToggle">Details</span>
                </summary>
                <div className="taskBody">
                    {task.blocked && <p><b>Blocked</b> · {task.blocked}</p>}
                    <p><b>Deliverable</b> · {task.deliverable
                        ? task.deliverable.title + ' · ' + task.deliverable.status
                        : task.missingLink ? 'Link unavailable' : 'None linked'}</p>
                    <p><b>Status history</b></p>
                    {task.history.length ? task.history.map(({ status, at }, i) => (
                        <p key={i}>{taskStatusLabel(status)} · <time dateTime={at}>{new Date(at).toLocaleString()}</time></p>
                    )) : <p>No recorded changes</p>}
                    <div>
                        {editor && <button type="button" className="editTask" aria-disabled={editor.pending}
                            onClick={() => editor.open(task.clientId ?? '', task.id)}>
                            <Pencil size={15} aria-hidden /> Edit task
                        </button>}
                        <Link prefetch={false} href={'/tasks?' + classic}>Open task in Classic <ArrowUpRight /></Link>
                        {task.deliverable && task.clientId &&
                            <Link prefetch={false} href={'/workspace/' + encodeURIComponent(task.clientId) + '?tab=deliverables'}>
                                Client deliverables <ArrowUpRight />
                            </Link>}
                    </div>
                </div>
            </details>
        </li>
    );
}

export function TaskPilot({ workLinks, initialClient, userId, data, editor }: Props) {
    const [client, setClient] = useState(initialClient);
    const [filter, setFilter] = useState(resolveTaskFilter(null, !!initialClient));
    const [assignee, setAssignee] = useState('');
    const [search, setSearch] = useState('');
    const created = editor?.created;
    const tasks = data?.tasks ?? [];
    const people = new Map<string, string>();
    for (const task of tasks) task.assigneeIds.forEach((id, i) => people.set(id, task.assignees[i]));
    const today = localDateKey();
    const shown = visibleTasks(tasks, filter, today, userId, client, assignee, search);
    function reset() {
        setClient(initialClient);
        setFilter(resolveTaskFilter(null, !!initialClient));
        setAssignee('');
        setSearch('');
    }
    return (
        <div className="approved ownerReview directory taskPilot">
            <section>
                <div className="reviewHeader">
                    <Link href="/experience/clients" prefetch={false}><ArrowLeft /> Clients</Link>
                    <span><LockKeyhole />{editor ? 'Owner workspace' : 'Read-only pilot'}</span>
                </div>
                <div className="rosterTitle">
                    <h1>Tasks</h1>
                    {editor && <button className="addTask" type="button" aria-disabled={editor.pending}
                        onClick={() => editor.open(client)}><Plus size={17} aria-hidden />New task</button>}
                    <Link prefetch={false} href={client ? '/tasks?client=' + encodeURIComponent(client) : '/tasks'}>
                        Classic tasks <ArrowUpRight />
                    </Link>
                </div>
                {workLinks && client && <ClientWorkLinks id={client} current="tasks" />}
                {!data ? <p role="alert">Could not load tasks. Reload this page or open Classic.</p> : <>
                    {editor?.error && <p role="alert">{editor.error}</p>}
                    {editor?.pending && <p role="status">Opening editor…</p>}
                    {editor && created && <p role="status" className="taskSaved">Created “{created.title}” ·{' '}
                        <button className="editTask" aria-disabled={editor.pending}
                            onClick={() => editor.open(created.clientId ?? '', created.id)}>Open task</button>
                    </p>}
                    <div className="rosterFilters">
                        <label><Search /><input aria-label="Search tasks" type="search" placeholder="Task, client or deliverable"
                            value={search} onChange={e => setSearch(e.target.value)} /></label>
                        <select aria-label="Task filter" value={filter} onChange={e => setFilter(resolveTaskFilter(e.target.value, !!client))}>
                            {Object.entries(taskFilterLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                        </select>
                        <select aria-label="Client" value={client} onChange={e => setClient(e.target.value)}>
                            <option value="">All clients</option>
                            {data.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                        <select aria-label="Assignee" value={assignee} onChange={e => setAssignee(e.target.value)}>
                            <option value="">All assignees</option>
                            {[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) =>
                                <option key={id} value={id}>{name}</option>)}
                        </select>
                    </div>
                    <div className="rosterCount">
                        <span role="status">{shown.length} of {tasks.length} top-level tasks</span>
                        <button onClick={reset}>Reset filters</button>
                    </div>
                    {shown.length ? <ul>{shown.map(task => <TaskRow key={task.id} task={task} today={today} editor={editor} />)}</ul>
                        : <p>{tasks.length ? 'No tasks match these filters.' : 'No tasks in this organization.'}</p>}
                </>}
            </section>
        </div>
    );
}
