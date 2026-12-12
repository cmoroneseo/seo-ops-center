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

export function linkedWork(tasks: Task[], clientId: string, tag: string) {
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
