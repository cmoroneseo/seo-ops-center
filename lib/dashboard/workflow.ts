import { sourceHref } from './sources';
import type { Task } from '../types';

export type WorkDraft = {
    clientId: string;
    title: string;
    description: string;
    tags: string[];
    category?: 'technical' | 'content' | 'strategy';
};

export function auditDraft(
    clientId: string,
    issue: {
        key: string;
        label: string;
        deductions: readonly { url: string; reasons: readonly string[] }[];
    },
): WorkDraft {
    const count = issue.deductions.length;
    const sample = issue.deductions.slice(0, 5).map((d) => d.url + ' — ' + d.reasons.join(', '));
    return {
        clientId,
        title: 'Resolve ' + issue.label.toLowerCase() + ' issues',
        description: [
            'Technical audit · ' + count + (count === 1 ? ' affected URL' : ' affected URLs'),
            ...sample,
            ...(count > sample.length ? ['See the technical audit for the remaining URLs.'] : []),
            'After the fix, run a new crawl and check the affected URLs.',
        ].join('\n'),
        tags: ['audit-' + issue.key],
    };
}

export function linkedWork(tasks: Task[], clientId: string, tag: string, linkedId?: string | null) {
    const direct = linkedId && tasks.find((t) => t.clientId === clientId && t.id === linkedId);
    if (direct) return direct;
    const matching = tasks.filter((t) => t.clientId === clientId && t.tags?.includes(tag));
    return matching.find((t) => t.status !== 'done') ?? matching[0];
}

export function prioritiesHref(clientId: string, days: number, signal?: string) {
    const query = new URLSearchParams({ view: 'priorities', client: clientId, days: String(days) });
    if (signal) query.set('signal', signal);
    return '/dashboard?' + query;
}

export function reportLibraryHref(clientId: string) {
    return '/reports?builder=1&client=' + encodeURIComponent(clientId);
}

export function priorityTags(signal: string, days: number) {
    return ['priority-' + signal, days === 7 ? 'search-window-7d' : 'search-window-28d'];
}

export function evidenceLinks(clientId: string, tags: string[] = []) {
    const base = '/workspace/' + encodeURIComponent(clientId) + '?tab=overview&studio=';
    const signal = tags.find((tag) => /^priority-(clicks|impressions|position)$/.test(tag))?.slice(9);
    const days = tags.includes('search-window-7d') ? 7 : 28;
    const category = tags.find((tag) => tag.startsWith('audit-'))?.slice(6);
    const brief = tags.find((tag) => tag.startsWith('brief-'))?.slice(6);
    return {
        brief: brief && base + 'briefs&record=' + encodeURIComponent(brief),
        audit: category && base + 'audit&record=' + encodeURIComponent(category),
        analytics: tags.includes('ga4-key-events') ? sourceHref(clientId, 'analytics', days) : undefined,
        recommendations: (signal || tags.includes('ga4-key-events')) && base + 'recommendations&days=' + days,
        priority: signal && prioritiesHref(clientId, days, signal),
    };
}
