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

// Names are accepted for older links only when they resolve to one client.
export function taskClientIndex(ids: string[], names: string[], filter: string | null) {
    if (!filter) return -1;
    const exact = ids.indexOf(filter);
    if (exact >= 0) return exact;
    const named = names.indexOf(filter);
    return named >= 0 && named === names.lastIndexOf(filter) ? named : null;
}

export function clientSectionHref(id: string, section: string | undefined, days: number, record?: string) {
    const params = new URLSearchParams();
    if (section || days === 7) params.set('tab', 'overview');
    if (section) params.set('studio', section);
    if (days === 7) params.set('days', '7');
    if (section && record) params.set('record', record);
    return '/workspace/' + encodeURIComponent(id) + (params.size ? '?' + params : '');
}
