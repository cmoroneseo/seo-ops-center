import { z } from 'zod';

export const proposal = z.object({
    kind: z.enum(['Fact', 'Voice', 'Customer insight']),
    label: z.string().trim().min(1).max(100),
    value: z.string().trim().min(1).max(800),
    source: z.string().trim().min(1).max(350),
    effective: z.iso.date(),
});
export type Entry = z.infer<typeof proposal> & {
    id: string;
    status: 'Pending' | 'Approved' | 'Rejected' | 'Superseded';
    reviewed?: string;
    reviewer?: string;
};
export const change = z.discriminatedUnion('action', [
    z.object({ action: z.literal('add'), item: proposal }),
    z.object({ action: z.enum(['approve','reject','remove']), id: z.uuid() }),
]);
export type Change = z.infer<typeof change>;

function key(entry: Entry) {
    return entry.kind + '/' + entry.label.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function applyChange(entries: Entry[], input: Change, reviewer: string, now: string): Entry[] {
    if (input.action === 'add') {
        if (entries.length >= 300) throw Error('Profile full');
        return [{ ...input.item, id: crypto.randomUUID(), status: 'Pending' }, ...entries];
    }
    const item = entries.find(row => row.id === input.id);
    if (!item) throw Error('Missing proposal');
    if (input.action === 'remove') return entries.filter(row => row.id !== input.id);
    if (item.status !== 'Pending') throw Error('Already reviewed');
    if (input.action === 'approve' && item.effective > now.slice(0,10)) throw Error('Future date');
    return entries.map(row => {
        if (row.id === input.id) return { ...row, reviewer, reviewed: now, status: input.action === 'approve' ? 'Approved' : 'Rejected' };
        if (input.action === 'approve' && key(row) === key(item) && row.status === 'Approved')
            return { ...row, status: 'Superseded' };
        return row;
    });
}

export type ApprovedGuidance = {
    revision: number;
    entries: (Pick<Entry, 'id' | 'kind' | 'label' | 'value' | 'source' | 'effective'> & { status: 'Approved' })[];
};

export function approvedEntries(entries: Entry[]): ApprovedGuidance['entries'] {
    const pending = new Set(entries.filter(row => row.status === 'Pending').map(key));
    return entries.filter(row => row.status === 'Approved' && !pending.has(key(row)))
        .map(({ id, kind, label, value, source, effective }) =>
            ({ id, kind, label, value, source, effective, status: 'Approved' }));
}

export function guidance(entries: Entry[]) {
    return approvedEntries(entries).map(row => (row.kind === 'Customer insight' ? 'What customers care about' : row.kind) +
            ' · ' + row.label + ' — ' + row.value + ' (' + row.source + ')');
}

export function suggestions(text: string, kind: Entry['kind']) {
    const lines = text.split(/\n+|(?<=[.!?])\s+/).map(line => line.trim())
        .filter(line => line.length >= 12 && line.length <= 800 && !/@|\d[\d ()-]{8,}\d/.test(line));
    if (kind === 'Voice') {
        const words = lines.join(' ').match(/\S+/g);
        if (!words) return [];
        return ['Use ' + (words.length / lines.length <= 16 ? 'short sentences' : 'detailed explanations') +
            (/\byou(r)?\b/i.test(text) ? ' and address the reader directly.' : ' with a descriptive tone.'),
            ...lines.slice(0,3)];
    }
    if (kind === 'Customer insight') {
        const themes = [
            ['Clear explanations', /explain|understand|walked me through/i],
            ['Pricing transparency', /price|cost|estimate|quote/i],
            ['Response time', /prompt|on time|quick|same day/i],
            ['Cleanliness', /clean|tidy|spotless/i],
            ['Trust', /honest|trust|pressure/i],
        ] as const;
        return themes.flatMap(([title, pattern]) => {
            const count = lines.filter(line => pattern.test(line)).length;
            return count ? [title + ' · ' + count + ' matching excerpts'] : [];
        });
    }
    return [...new Set(lines)].sort((a,b) => Number(/warrant|service|since|certified/i.test(b)) -
        Number(/warrant|service|since|certified/i.test(a))).slice(0,12);
}
