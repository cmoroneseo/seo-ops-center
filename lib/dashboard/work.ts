import type { Task } from '../types';

export function matchingWork(tasks: Task[], deliverableId: string | null, search: string) {
    const query = search.trim().toLowerCase();
    return tasks.filter(
        (task) =>
            (!deliverableId || task.deliverableId === deliverableId) &&
            (!query ||
                [task.title, task.clientName, ...(task.tags ?? [])].some((value) =>
                    value?.toLowerCase().includes(query),
                )),
    );
}

export function deliveryProgress(delivered: number, total: number | null) {
    if (!total || total < 0) return null;
    return Math.round((delivered / total) * 100);
}
