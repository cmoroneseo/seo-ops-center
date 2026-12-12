import type { PagePlaybookId } from './types';

export type TemplateReference = {
    title: string;
    url: string;
    query: string;
    pattern: string;
    caveat: string;
};

export const RESEARCH_DATE = 'December 3, 2026 (UTC)';
export const GOOGLE_DOORWAY_GUIDANCE = 'https://developers.google.com/search/docs/essentials/spam-policies#doorway-abuse';
export const GOOGLE_HELPFUL_CONTENT = 'https://developers.google.com/search/docs/fundamentals/creating-helpful-content';

export const TEMPLATE_REFERENCES: Record<PagePlaybookId, readonly TemplateReference[]> = {
    service: [
        {
            title: 'True Quality Plumbing · Water heater repair',
            url: 'https://truequalityplumbing.com/services/water-heater-repair/',
            query: 'water heater repair Riverside County plumber',
            pattern: 'Pairs a phone and estimate action with symptom-led guidance, diagnosis, and a repair-versus-replacement decision. Links to adjacent water heater services.',
            caveat: 'Adapt the decision guidance to the provider’s actual inspection process. Do not copy claims or prices.',
        },
        {
            title: 'Big B’s · Air conditioning repair',
            url: 'https://www.bigbhomepro.com/air-conditioning/repair/',
            query: 'AC repair Murrieta Temecula air conditioning repair services',
            pattern: 'Uses one core repair page for multiple cities. Supported systems, common faults, credentials, and a booking action help qualify the lead.',
            caveat: 'Condense long lists and verify any financing, availability, and credential language.',
        },
    ],
    location: [
        {
            title: 'Staiger Plumbing · Chino Hills',
            url: 'https://staigerplumbing.org/service-areas/chino-hills',
            query: '"Chino Hills" plumbing services Chino Hills licensed plumber service areas',
            pattern: 'Routes users to the plumbing services offered in the city. The page includes written-estimate information, licensing, and nearby areas.',
            caveat: 'Verify the connection between local conditions and actual jobs; a neighborhood list is not proof.',
        },
        {
            title: 'BrightView · Rancho Cucamonga',
            url: 'https://www.brightview.com/local/rancho-cucamonga-ca/landscape-services',
            query: 'commercial landscape services Rancho Cucamonga CA',
            pattern: 'Sets commercial audience expectations before showing jump links and distinct service categories.',
            caveat: 'An established national brand is not a baseline for a local operator; adapt only the useful navigation.',
        },
        {
            title: 'Veteran’s Choice · Temecula AC repair',
            url: 'https://veteranschoiceinc.com/location/temecula-ca/air-conditioning-repair/',
            query: 'ac repair temecula ca',
            pattern: 'Matches a specific service and city, then addresses symptoms, repair versus replacement, common questions, and scheduling.',
            caveat: 'Local differentiation is limited. Use city-specific proof rather than cloning that page across markets.',
        },
        {
            title: 'Five Stars Builders · Rancho Cucamonga landscaping',
            url: 'https://www.fivestarsbuildersusa.com/locations/rancho-cucamonga',
            query: 'backyard landscaping Rancho Cucamonga CA',
            pattern: 'Pairs imagery and a form with locally framed lot, wind, and HOA considerations tied to landscaping decisions.',
            caveat: 'Confirm where project images were taken and verify HOA requirements at the property level. Avoid repeated neighborhood copy.',
        },
    ],
    'services-hub': [],
    'blog-index': [],
    'blog-post': [],
};
