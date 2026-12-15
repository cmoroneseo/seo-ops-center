type Switches = Record<string, string | undefined> & {
    SEO_OPS_PREVIEW?: string;
    SEO_OPS_PREVIEW_ORGS?: string;
    SEO_OPS_COBALT_ORGS?: string;
};

export type Experience = { organizationId: string; cobalt: boolean };

export function dashboardExperience(env: Switches, id?: string | null): Experience | null {
    // Organization previews include public reports and portal pages. Keep them out of production.
    if (env.SEO_OPS_OWNER_PILOT === 'true') return null;
    if (env.VERCEL_ENV === 'production' || (env.NODE_ENV === 'production' && env.VERCEL_ENV !== 'preview'))
        return null;
    if (env.SEO_OPS_PREVIEW !== 'true' || !id || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
        return null;
    const contains = (list?: string) =>
        list?.split(',').some((value) => value.trim().toLowerCase() === id.toLowerCase()) ?? false;
    if (!contains(env.SEO_OPS_PREVIEW_ORGS)) return null;
    return { organizationId: id, cobalt: contains(env.SEO_OPS_COBALT_ORGS) };
}

export function activeExperience(config: Experience | null, organizationId: string | undefined, path: string) {
    if (!config || config.organizationId !== organizationId) return null;
    const route = path.replace(/\/$/, '');
    const eligible = Object.hasOwn(dashboardTitles, route)
        || /^\/workspace\/[^/]+(?:\/setup)?$/.test(route)
        || /^\/(?:reports|client-portal|approvals)\/[^/]+$/.test(route);
    return eligible ? config : null;
}

const dashboardTitles: Record<string, string> = {
    '/dashboard': 'Search overview',
    '/agency': 'Portfolio',
    '/workspace': 'Clients',
    '/tasks': 'Tasks',
    '/deliverables': 'Deliverables',
    '/reports': 'Reports',
    '/reports/close': 'Month close',
    '/reports/position-tracking': 'Position tracking',
    '/approvals': 'Approvals',
    '/page-templates': 'Page templates',
    '/planner': 'Planner',
    '/operations': 'Operations',
    '/timesheets': 'Timesheets',
    '/settings': 'Settings',
    '/training': 'Training',
};

export function dashboardTitle(path: string, view: string | null) {
    if (path === '/dashboard' && view === 'priorities') return 'Priorities';
    if (Object.hasOwn(dashboardTitles, path)) return dashboardTitles[path];
    if (path.startsWith('/reports/')) return 'Report builder';
    if (path.startsWith('/client-portal/')) return 'Client portal';
    if (path.endsWith('/setup')) return 'Guided setup';
    return 'Clients';
}
