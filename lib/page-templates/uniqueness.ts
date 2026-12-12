import type { PagePlaybookId } from './types';

export const DEFAULT_LOCATION_PAGE_CAP = 10;

export const PAGE_PLAYBOOK_UNIQUENESS_GUIDANCE =
    'Plan one page playbook per template, service, and location within a client set. Each location page needs a city. Do not add a service page for a city already covered by a location page. Review intent overlap if the set exceeds ' +
    DEFAULT_LOCATION_PAGE_CAP + ' location pages.';

type PlannedPagePlaybook = {
    templateId: PagePlaybookId;
    service?: string | null;
    location?: string | null;
};

type PagePlaybookSetError =
    | { code: 'duplicate-key'; index: number; firstIndex: number }
    | { code: 'missing-location'; index: number }
    | { code: 'service-x-city'; index: number; location: string };

type PagePlaybookSetWarning = { code: 'location-cap'; count: number; cap: number };

function normalize(value?: string | null): string {
    return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function pagePlaybookKey({ templateId, service, location }: PlannedPagePlaybook): string {
    return JSON.stringify([normalize(templateId), normalize(service), normalize(location)]);
}

/** Validate the planned pages for a single client. */
export function validatePagePlaybookSet(planned: readonly PlannedPagePlaybook[]): {
    errors: PagePlaybookSetError[];
    warnings: PagePlaybookSetWarning[];
} {
    const locations = planned.filter(page => page.templateId === 'location');
    const locationCities = new Set(locations.map(page => normalize(page.location)));
    const seen = new Map<string, number>();
    const errors: PagePlaybookSetError[] = [];
    const warnings: PagePlaybookSetWarning[] = [];

    planned.forEach((page, index) => {
        const key = pagePlaybookKey(page);
        const firstIndex = seen.get(key);
        if (firstIndex === undefined) seen.set(key, index);
        else errors.push({ code: 'duplicate-key', index, firstIndex });

        const location = normalize(page.location);
        if (page.templateId === 'location' && !location) {
            errors.push({ code: 'missing-location', index });
        }
        if (page.templateId === 'service' && location && locationCities.has(location)) {
            errors.push({ code: 'service-x-city', index, location });
        }
    });

    if (locations.length > DEFAULT_LOCATION_PAGE_CAP) {
        warnings.push({ code: 'location-cap', count: locations.length, cap: DEFAULT_LOCATION_PAGE_CAP });
    }
    return { errors, warnings };
}
