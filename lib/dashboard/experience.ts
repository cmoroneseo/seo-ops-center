type Switches = Record<string, string | undefined> & {
    SEO_OPS_PREVIEW?: string;
    SEO_OPS_PREVIEW_ORGS?: string;
    SEO_OPS_COBALT_ORGS?: string;
};

export type Experience = { organizationId: string; cobalt: boolean };

export function dashboardExperience(env: Switches, id?: string | null): Experience | null {
    if (env.SEO_OPS_PREVIEW !== 'true' || !id || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
        return null;
    const contains = (list?: string) =>
        list?.split(',').some((value) => value.trim().toLowerCase() === id.toLowerCase()) ?? false;
    if (!contains(env.SEO_OPS_PREVIEW_ORGS)) return null;
    return { organizationId: id, cobalt: contains(env.SEO_OPS_COBALT_ORGS) };
}

export function activeExperience(config: Experience | null, organizationId: string | undefined, path: string) {
    if (!config || config.organizationId !== organizationId) return null;
    const eligible = path === '/dashboard' || path === '/agency' || path === '/tasks' || path === '/deliverables' || /^\/workspace(?:\/[^/]+)?\/?$/.test(path);
    return eligible ? config : null;
}
