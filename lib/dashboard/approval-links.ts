import { groups, type Group } from '../approvals-v2/list';
import { clientSectionHref } from './work';

export const reviewTypes = {
    blog: 'Blog',
    service: 'Service page',
    city: 'City page',
    page: 'All pages',
    gbp_post: 'GBP posts',
    mockup: 'Design mockup',
};
export function reviewFilters(params: Pick<URLSearchParams, 'get'>) {
    const status = params.get('review') || '';
    const type = params.get('reviewType') || '';
    return {
        review: groups.includes(status as Group) ? status : '',
        reviewType: Object.hasOwn(reviewTypes, type) ? type : '',
        reviewQ: (params.get('reviewQ') || '').trim().slice(0, 200),
    };
}
export function reviewSuffix(filters: ReturnType<typeof reviewFilters>) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    return p.size ? '&' + p : '';
}
export function approvalBack(clientId: string | undefined, params: Pick<URLSearchParams, 'get'>) {
    if (!clientId || params.get('from') !== 'workspace') return { href: '/approvals', label: 'Approvals' };
    return {
        href:
            clientSectionHref(clientId, 'approvals', params.get('days') === '7' ? 7 : 28) +
            reviewSuffix(reviewFilters(params)),
        label: 'Client approvals',
    };
}
