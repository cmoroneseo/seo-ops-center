import type { Task, Deliverable } from '../types';
import { filterTasks, localDateKey } from '../tasks/my-tasks';

export function dashboardWorkload(tasks: Task[], deliverables: Deliverable[], today: string) {
    const count = (filter: Parameters<typeof filterTasks>[1]) => filterTasks(tasks, filter, today).length;
    const dates = Array.from({ length: 7 }, (_, offset) => {
        const day = new Date(today + 'T12:00:00');
        day.setDate(day.getDate() + offset);
        return { date: localDateKey(day), tasks: [] as Task[] };
    });
    const byDate = new Map(dates.map((day) => [day.date, day.tasks]));
    for (const task of tasks) {
        if (task.status !== 'done' && task.dueDate) byDate.get(task.dueDate)?.push(task);
    }
    return {
        dates,
        done: count('done'),
        started: count('in_progress'),
        todo: count('todo'),
        overdue: count('overdue'),
        unassigned: count('unassigned'),
        undated: count('no_due_date'),
        delivered: deliverables.filter((d) => d.status === 'Approved' || d.status === 'Published').length,
        underway: deliverables.filter((d) => d.status === 'In Progress' || d.status === 'Review').length,
        pending: deliverables.filter((d) => d.status === 'Pending').length,
    };
}
