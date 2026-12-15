import type { Task } from '../types';
import { sourceHref } from './sources';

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

/**
 * Shortcuts above a Classic client tab inside the owner redesign. Content opens
 * the redesigned planner for the same client, matching the Delivery card.
 */
export function clientShortcuts(id: string, campaignWorkspace: boolean, days: number) {
    const tab = (key: string) => '/workspace/' + encodeURIComponent(id) + '?tab=' + key;
    const campaign = campaignWorkspace ? 'campaign-workspace' : 'campaign';
    return [
        { key: 'overview', label: 'Overview', href: tab('overview') },
        { key: 'insights', label: 'Performance', href: tab('insights') },
        { key: 'keyword-rankings', label: 'Keyword rankings', href: tab('keyword-rankings') },
        { key: campaign, label: campaignWorkspace ? 'Roadmap' : 'SEO plan', href: tab(campaign) },
        { key: 'changes', label: 'SEO Tests', href: tab('changes') },
        { key: 'tasks', label: 'Tasks', href: tab('tasks') },
        { key: 'deliverables', label: 'Deliverables', href: tab('deliverables') },
        { key: 'planner', label: 'Content', href: clientSectionHref(id, 'planner', days) },
        { key: 'integrations', label: 'Integrations', href: sourceHref(id, 'connections', days) },
    ];
}

export function clientSectionHref(id: string, section: string | undefined, days: number, record?: string) {
    const params = new URLSearchParams();
    if (section || days === 7) params.set('tab', 'overview');
    if (section) params.set('studio', section);
    if (days === 7) params.set('days', '7');
    if (section && record) params.set('record', record);
    return '/workspace/' + encodeURIComponent(id) + (params.size ? '?' + params : '');
}
