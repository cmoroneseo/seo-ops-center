import { GOOGLE_DOORWAY_GUIDANCE, GOOGLE_HELPFUL_CONTENT, RESEARCH_DATE, TEMPLATE_REFERENCES } from './evidence';

export type TemplateId = 'service-page' | 'city-page' | 'service-in-city';
export type SectionKind = 'hero' | 'intro' | 'grid' | 'proof' | 'steps' | 'faq' | 'cta';

type Section = {
    title: string;
    kind: SectionKind;
    guidance: string;
    optional?: boolean;
};

export type PageTemplate = {
    id: TemplateId;
    name: string;
    intent: string;
    useWhen: string;
    avoidWhen: string;
    path: string;
    primaryLink: string;
    sections: readonly Section[];
    checks: readonly string[];
};

const quote: Section = {
    title: 'Final action', kind: 'cta',
    guidance: 'Repeat the primary call or quote CTA. Set expectations for what happens next and offer a secondary contact option only if useful.',
};
const faq: Section = {
    title: 'Questions customers actually ask', kind: 'faq', optional: true,
    guidance: 'Answer unresolved questions about fit, pricing factors, access, or scheduling. Keep answers direct and sourced from the team. Omit if the page already answers them.',
};

export const PAGE_TEMPLATES: readonly PageTemplate[] = [
    {
        id: 'service-page', name: 'Core service page', intent: 'One service, broad service area',
        useWhen: 'A visitor wants to understand or buy one service. This is the main page for the service across the business’s coverage area.',
        avoidWhen: 'People are looking for a provider in one city across several services. Use a city hub instead.',
        path: '/services/[service-slug]',
        primaryLink: 'Link to the service-area hub or relevant cities, related services, and a contact or quote page as naturally as possible.',
        sections: [
            { title: '[Service] by [Brand]', kind: 'hero', guidance: 'Name the service in the H1, explain the outcome in one sentence, show a real job photo, and give one primary CTA.' },
            { title: 'When you need [Service]', kind: 'intro', guidance: 'Describe the situations and symptoms that prompt this search. Explain who the service is for and when a different service is a better fit.' },
            { title: 'What is included', kind: 'grid', guidance: 'Explain options, scope, exclusions, and the factors that change price. Link out only to related services that answer a separate need.' },
            { title: 'What happens next', kind: 'steps', guidance: 'Walk through diagnosis, quote, work, and handoff using the real process. Call out timing or prep only when verified.' },
            { title: 'Proof from real jobs', kind: 'proof', guidance: 'Show relevant project photos, a short outcome, review, credentials, or warranty. Attribute each and use first-party evidence.' },
            faq,
            quote,
        ],
        checks: ['H1, title tag, slug, and primary CTA reflect the same service.', 'Explain pricing factors without inventing ranges, guarantees, or turnaround.', 'Verify photo rights, describe informative images in alt text, and test call/form actions.'],
    },
    {
        id: 'city-page', name: 'City service-area hub', intent: 'One city, multiple services',
        useWhen: 'The city is genuinely served and people want to know which services are available there. The city can support useful, specific proof.',
        avoidWhen: 'There is no distinct local evidence or coverage guidance. Use one broader service-area page instead of swapping city names.',
        path: '/service-areas/[city-slug]',
        primaryLink: 'Link each city service card to its core service page, and link back from relevant core service pages. Mention nearby areas only when the coverage information is useful.',
        sections: [
            { title: '[Primary trade] in [City]', kind: 'hero', guidance: 'Name the trade and real city coverage clearly. Include a call or quote CTA. Say “serving” rather than implying an office if one does not exist.' },
            { title: 'Where and how we serve [City]', kind: 'intro', guidance: 'Resolve coverage, access, travel, response, or scheduling questions with accurate service boundaries. Skip generic city history and landmark lists.' },
            { title: 'Services available in [City]', kind: 'grid', guidance: 'Show only the actual service menu in this city. Use concise descriptions and links to the main service pages.' },
            { title: 'Recent work near [City]', kind: 'proof', guidance: 'Show a verified job, local photo, or attributable review that supports local service. Explain what happened, not just where.' },
            { title: 'How to get service', kind: 'steps', optional: true, guidance: 'Give the local booking steps, service hours, or dispatch expectations if they differ or help a visitor decide.' },
            faq,
            quote,
        ],
        checks: ['Record genuine local evidence before requesting publication.', 'Do not add a fictitious address, office, or city-specific promise.', 'Have a reviewer compare neighboring pages for meaningful differences beyond place names.'],
    },
    {
        id: 'service-in-city', name: 'Service in a city', intent: 'One service, one city',
        useWhen: 'Search intent is specific to the service and city, and the business has a genuinely different local story or decision-making information.',
        avoidWhen: 'The core service page or city hub already serves the intent, or only the city name changes. Prefer the existing page and build useful links.',
        path: '/service-areas/[city-slug]/[service-slug]',
        primaryLink: 'Link to the city hub and core service page; link back from the city hub when the dedicated page adds value. Do not create every service × city combination.',
        sections: [
            { title: '[Service] in [City]', kind: 'hero', guidance: 'Lead with the specific job and city. Show a verified local project photo or other relevant evidence near the primary quote or call CTA.' },
            { title: 'A local example', kind: 'proof', guidance: 'Show problem, work performed, and outcome. Use a permitted photo or attributable review. Do not invent a case study.' },
            { title: 'What you need to know locally', kind: 'intro', optional: true, guidance: 'Explain the real local constraint or service difference. Cite the source for claims about water, weather, codes, or permits; otherwise omit them.' },
            { title: 'Options and next steps', kind: 'steps', guidance: 'Summarize options and the first decision. Link to the main service guide rather than repeating it.' },
            faq,
            quote,
        ],
        checks: ['Verify whether the query requires its own page rather than a better service or city hub.', 'Keep only evidence and advice genuinely relevant to this service and market.', 'Check the existing URLs and internal links to avoid unnecessary intent overlap.'],
    },
];

export function pageTemplateById(value?: string): PageTemplate {
    return PAGE_TEMPLATES.find(template => template.id === value) ?? PAGE_TEMPLATES[0];
}

export type BriefInputs = { brand?: string; service?: string; city?: string };

function singleLine(value?: string): string {
    return (value ?? '').replace(/\s+/g, ' ').replace(/[\\`*_\[\]<>]/g, '').trim().slice(0, 90);
}

export function buildTemplateBrief(template: PageTemplate, inputs: BriefInputs = {}): string {
    const brand = singleLine(inputs.brand) || '[Brand]';
    const service = singleLine(inputs.service) || '[Service]';
    const city = singleLine(inputs.city) || '[City]';
    const replace = (value: string) => value
        .replace(/\[(Brand|Service|City)\]/g, (_token, key: 'Brand' | 'Service' | 'City') =>
            ({ Brand: brand, Service: service, City: city })[key]);
    return [
        '# ' + template.name + ' brief',
        '',
        '- Brand: ' + brand,
        '- Service / primary trade: ' + service,
        ...(template.id === 'service-page' ? [] : ['- City / market: ' + city]),
        '- Proposed URL: ' + template.path + ' (adapt to the existing site architecture)',
        '- Title tag: [Draft]',
        '- Meta description: [Draft]',
        '- Primary search intent: ' + template.intent,
        '- Primary CTA and destination: [Choose]',
        '- Proof assets and owner: [Verify]',
        '',
        '## Page structure',
        ...template.sections.flatMap((section, index) => [
            '', '### ' + (index + 1) + '. ' + replace(section.title) + (section.optional ? ' (optional)' : ''), section.guidance,
        ]),
        '',
        '## Links',
        template.primaryLink,
        '',
        '## Pre-publication check',
        ...template.checks.map(check => '- [ ] ' + check),
        '- [ ] Validate titles, links, media, and mobile CTA behavior. Assign a reviewer.',
        '',
        '## Research to reference',
        'Observed public search listings on ' + RESEARCH_DATE + '; exact Google ranks, searcher location, and device were not verified.',
        ...TEMPLATE_REFERENCES[template.id].map(ref => '- ' + ref.title + ': ' + ref.url + ' (query: ' + ref.query + ')'),
        '- Google helpful content guidance: ' + GOOGLE_HELPFUL_CONTENT,
        '- Google doorway abuse policy: ' + GOOGLE_DOORWAY_GUIDANCE,
        '',
        '## How to test',
        'Log the launch date. Compare Search Console query/landing-page data and relevant leads before and after launch using comparable periods. Record other site or campaign changes. A ranking observation is a reference, not evidence that the template caused the result.',
        '',
    ].join('\n');
}
