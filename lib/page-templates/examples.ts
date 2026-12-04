import type { TemplateId } from './templates';

type Size = { width: number; height: number };
export type TemplateExampleView = 'desktop' | 'mobile';

export const TEMPLATE_EXAMPLES: Record<TemplateId, {
    title: string;
    takeaway: string;
    sizes: Record<TemplateExampleView, Size>;
}> = {
    'service-page': {
        title: 'Water heater repair',
        takeaway: 'A prominent booking action leads into symptoms, repair-or-replace guidance, and what happens during a visit.',
        sizes: { desktop: { width: 1440, height: 2396 }, mobile: { width: 700, height: 4574 } },
    },
    'city-page': {
        title: 'Plumbing in Temecula',
        takeaway: 'Coverage comes before the service directory so visitors can confirm their address is served and find the right service.',
        sizes: { desktop: { width: 1440, height: 2177 }, mobile: { width: 430, height: 2614 } },
    },
    'service-in-city': {
        title: 'Water heater repair in Temecula',
        takeaway: 'A booking action and local job example distinguish this page from the general service guide.',
        sizes: { desktop: { width: 1440, height: 2177 }, mobile: { width: 430, height: 2710 } },
    },
};
