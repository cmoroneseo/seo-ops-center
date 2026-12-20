import type { LeadCounts } from '@/lib/search-reporting/tracked-pages-whatconverts';

export function countLabel(count: number, singular: string, plural = singular + 's') {
    return count.toLocaleString('en-US') + ' ' + (count === 1 ? singular : plural);
}

export function leadBreakdown({ calls, forms, textMessages }: LeadCounts) {
    return [countLabel(calls, 'call'), countLabel(forms, 'form'), countLabel(textMessages, 'text')].join(' · ');
}
