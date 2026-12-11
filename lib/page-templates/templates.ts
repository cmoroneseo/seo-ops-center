import { GOOGLE_DOORWAY_GUIDANCE, GOOGLE_HELPFUL_CONTENT, RESEARCH_DATE, TEMPLATE_REFERENCES } from './evidence';
import { PAGE_PLAYBOOK_SLOTS } from './slots.generated';
import {
    PAGE_PLAYBOOK_SLOT_SOURCE_LABELS,
    type PagePlaybook,
    type PagePlaybookId,
    type PagePlaybookSection,
    type PagePlaybookSlot,
} from './types';
import { PAGE_PLAYBOOK_UNIQUENESS_GUIDANCE } from './uniqueness';

const mobileCheck = 'No horizontal scroll at a 390 px viewport';
type SectionDetails = Omit<PagePlaybookSection, 'kind' | 'slots'>;

function pagePlaybookSections<Id extends PagePlaybookId>(
    id: Id,
    details: Record<keyof (typeof PAGE_PLAYBOOK_SLOTS)[Id], SectionDetails>,
): PagePlaybookSection[] {
    const slots: Record<string, readonly PagePlaybookSlot[]> = PAGE_PLAYBOOK_SLOTS[id];
    return Object.entries<SectionDetails>(details).map(([key, section]) => ({
        ...section,
        kind: key === 'hero' ? 'hero' : key === 'cta' ? 'cta' : 'content',
        slots: slots[key],
    }));
}

// Section order and SEO rules use the unconfirmed round-one mapping and canvas annotations.
export const PAGE_PLAYBOOKS: readonly PagePlaybook[] = [
    {
        id: 'location',
        name: 'Location page',
        intent: 'One city, led by the primary service',
        useWhen: 'The city is genuinely served and people want to know which services are available there. The city can support useful, specific proof.',
        avoidWhen: 'There is no distinct local evidence or coverage guidance. Use one broader service-area page instead of swapping city names. If the core service page or city hub already serves the intent, or only the city name changes, improve the existing page and build useful links.',
        urlPattern: '/service-areas/[city-slug]/ or /[city-slug]-[state-slug]/',
        titlePattern: '[PRIMARY SERVICE] in [PAGE CITY], [STATE] | [BUSINESS NAME]',
        metaRule: '150–155 characters. Include the service, the city, one verified proof point, and a call to action.',
        schema: ['BreadcrumbList', 'LocalBusiness', 'Review', 'AggregateRating', 'FAQPage'],
        wordCount: 300,
        researched: true,
        primaryLink: 'Link each city service card to its core service page, and link back from relevant core service pages. Mention nearby areas only when the coverage information is useful. Do not create every service × city combination.',
        sections: pagePlaybookSections('location', {
            hero: { title: 'Hero and header', guidance: 'Use one H1 with the primary service, page city, and state. Use “serving” when there is no local office. Add tap-to-call in the top bar and navigation, a three-field quote form, and breadcrumbs marked up with BreadcrumbList.' },
            trust: { title: 'Trust strip', guidance: 'Show verified licensing, insurance, hours and connected Google Business Profile data. Display local business and availability claims only after client confirmation.' },
            about: { title: 'About and local coverage', guidance: 'Write at least 300 words of unique local copy across the page. Tie neighborhoods, local conditions or requirements to actual jobs and customer decisions. Skip generic city history and landmark lists.' },
            services: { title: 'Services available in this city', guidance: 'Show only services actually offered here. Use service and city anchors to the corresponding core service pages.' },
            proof: { title: 'Why customers choose the business', guidance: 'Use verifiable figures for local experience, completed work, response times and warranty terms.' },
            coverage: { title: 'Where we work', guidance: 'Name at least two neighborhoods actually served and add relevant postal codes. Use a map only for a verified public address. Match name, address, and phone to the Google Business Profile character for character where applicable.' },
            reviews: { title: 'Local reviews', guidance: 'Choose attributable reviews that support local service. Use Review and AggregateRating only for reviews visible on the page where eligible.' },
            projects: { title: 'Recent work in [PAGE CITY]', guidance: 'Show a real local project or a city-named review as local proof. Use permitted job photos with descriptive filenames such as [service-slug]-[city-slug].webp and informative alt text.' },
            faq: { title: 'Questions local customers ask', guidance: 'Answer real questions about arrival, costs, coverage, credentials, urgent work or financing when relevant. Keep visible answers to 40–60 words for FAQPage markup.' },
            nearby: { title: 'Nearby areas', guidance: 'Link to existing neighboring location pages where the coverage information helps visitors.' },
            cta: { title: 'Final CTA and footer', guidance: 'Repeat the primary call or quote action. Keep sitewide business details consistent. Use LocalBusiness or the applicable subtype with verified name, address, phone, hours, geo, areaServed and sameAs as applicable.' },
        }),
        checks: [
            'Record genuine local evidence before requesting publication.',
            'Do not add a fictitious address, office, or city-specific promise.',
            'Have a reviewer compare neighboring pages for meaningful differences beyond place names.',
            'Verify whether the query requires its own page rather than a better service or city hub.',
            'Keep only evidence and advice genuinely relevant to this service and market.',
            'Check the existing URLs and internal links to avoid unnecessary intent overlap.',
            'Have the client confirm “Locally owned,” “Based in [PAGE CITY] since [FOUNDED YEAR],” “Same-day,” and “Upfront pricing” before publication.',
            'Keep the title under 60 characters and use unique copy for each city.',
            PAGE_PLAYBOOK_UNIQUENESS_GUIDANCE,
            mobileCheck,
        ],
    },
    {
        id: 'service',
        name: 'Service page',
        intent: 'One service, broad service area',
        useWhen: 'A visitor wants to understand or buy one service. This is the main page for the service across the business’s coverage area.',
        avoidWhen: 'People are looking for a provider in one city across several services. Use a city hub instead.',
        urlPattern: '/services/[service-slug]/',
        titlePattern: '[PRIMARY SERVICE] in [PRIMARY CITY], [STATE] | [BUSINESS NAME]',
        metaRule: '150–155 characters. Include the problem, solution, verified proof, and a call to action.',
        schema: ['Service', 'FAQPage', 'HowTo (optional)'],
        wordCount: 800,
        researched: true,
        primaryLink: 'Link to the service-area hub or relevant cities, related services, and a contact or quote page as naturally as possible.',
        sections: pagePlaybookSections('service', {
            hero: { title: 'Hero and header', guidance: 'Use one H1 naming the service and primary city. Address the visitor’s immediate need and make the call and form actions visible before scrolling.' },
            service: { title: 'The service and what is included', guidance: 'Write at least 800 words of body copy. Lead with a direct answer in the first two sentences. Use H2s for customer questions, explain scope, and link to related guides, services and location pages.' },
            signs: { title: 'When to consider this service', guidance: 'Use common situations from long-tail queries. Give each sign its own useful sentence and link to an in-depth guide when available.' },
            process: { title: 'How it works', guidance: 'Describe the actual four-step process using an HTML ordered list. HowTo markup is optional where applicable.' },
            pricing: { title: 'Pricing', guidance: 'Use an HTML price table with headers, verified ranges and the factors that change them.' },
            brands: { title: 'Brands and materials', guidance: 'Show relevant brands or manufacturers only when applicable and use logos only with permission.' },
            reviews: { title: 'Service-specific proof', guidance: 'Use real, visible reviews that name the service. Add Service schema with areaServed and aggregateRating where supported by those reviews.' },
            faq: { title: 'Common questions', guidance: 'Use questions customers ask and keep answers visible. Aim for 40–60 words per answer with FAQPage markup.' },
            coverage: { title: 'Where the service is available', guidance: 'Link to location pages where the service is offered and link back from those pages. Use anchors that name the service and city.' },
            cta: { title: 'Final CTA and footer', guidance: 'Repeat the same call action after pricing, after proof, and at the bottom. Use consistent wording for tracking.' },
        }),
        checks: [
            'H1, title tag, slug, and primary CTA reflect the same service.',
            'Explain pricing factors without inventing ranges, guarantees, or turnaround.',
            'Verify photo rights, describe informative images in alt text, and test call/form actions.',
            'Keep the title under 60 characters and the service slug short and keyword-first, without dates or IDs.',
            'Check the location page list before planning a city-specific service page. Apply the page playbook uniqueness rule.',
            mobileCheck,
        ],
    },
    {
        id: 'services-hub',
        name: 'All services page',
        intent: 'Browse and choose among the services offered',
        useWhen: 'Visitors need to explore the full service mix and choose the right core service page.',
        avoidWhen: 'The query is about one specific service. Use its core service page for that intent.',
        urlPattern: '/services/',
        titlePattern: '[TRADE] Services in [PRIMARY CITY], [STATE] | [BUSINESS NAME]',
        metaRule: 'List the main services, the primary city, and a call to action.',
        schema: ['CollectionPage', 'ItemList', 'Service', 'LocalBusiness', 'FAQPage'],
        researched: false,
        primaryLink: 'Link each card to its canonical service page with service and city anchor text. Link back to the services hub in service breadcrumbs and link to the actual location pages.',
        sections: pagePlaybookSections('services-hub', {
            hero: { title: 'Hero and header', guidance: 'Use a short hero with a broad category keyword and the primary city. Help the visitor reach the right service in one click.' },
            jump_links: { title: 'Category jump links', guidance: 'Use links to real IDs on the matching category headings.' },
            categories: { title: 'Service categories and cards', guidance: 'Organize the full service mix into three to five categories. Use an H2 and one introductory sentence for each, followed by cards linking to the canonical service pages.' },
            routing: { title: 'Help visitors choose a service', guidance: 'Route readers from common needs to the most relevant service page.' },
            audiences: { title: 'Residential and commercial paths', guidance: 'Separate residential and commercial paths only when the business serves both.' },
            reviews: { title: 'Company-wide proof', guidance: 'Use company-wide reviews on the hub. Place reviews about one specific service on its core page.' },
            faq: { title: 'Company-wide questions', guidance: 'Answer questions about the full service mix. Use FAQPage markup for visible questions that apply to the business as a whole.' },
            coverage: { title: 'Service areas', guidance: 'Link to actual city pages using a shared coverage list where appropriate.' },
            cta: { title: 'Final CTA and footer', guidance: 'Offer a clear contact action after the service directory. Model the hub as a CollectionPage or ItemList of Service entities plus LocalBusiness.' },
        }),
        checks: [
            'Keep the title under 60 characters. Use three to five service categories and test each jump link against its heading ID.',
            'Verify every service card links to its canonical page with service and city in the anchor.',
            'Show separate residential and commercial paths only when both are offered.',
            mobileCheck,
        ],
    },
    {
        id: 'blog-index',
        name: 'Blog index',
        intent: 'Discover guides and browse articles by topic',
        useWhen: 'Readers need one entry point for the blog, with a featured guide, topic categories, and recent articles.',
        avoidWhen: 'The search calls for a specific answer or guide. Use an article and link it from the index or category page.',
        urlPattern: '/blog/ or /blog/page/[page-number]/ for page 2 onward',
        titlePattern: '[TRADE] Tips for [AUDIENCE] in [PRIMARY CITY] | [BUSINESS NAME] Blog',
        metaRule: 'Describe the audience and the topics the blog covers.',
        schema: ['Blog', 'ItemList'],
        researched: false,
        primaryLink: 'Link to the blog from the main navigation and footer and include it in the XML sitemap. Link to crawlable categories, the pillar guide, and older articles via plain pagination links.',
        sections: pagePlaybookSections('blog-index', {
            hero: { title: 'Hero and header', guidance: 'Write an H1 naming the topic and audience. Provide search for visitors looking for a particular answer.' },
            categories: { title: 'Topic categories', guidance: 'Use five to eight actual topic clusters. Give each a crawlable category page with a short introduction.' },
            featured: { title: 'Featured pillar guide', guidance: 'Pin a guide on a target topic and rotate it quarterly.' },
            articles: { title: 'Latest articles and pagination', guidance: 'Use linked H3 titles, category, a 20–25 word excerpt, date, read time and author. Use time elements with datetime, dimensions on images, and lazy loading below the fold. Give paginated URLs unique titles with the page number and self-referencing canonicals.' },
            sidebar: { title: 'Categories and most-read articles', guidance: 'Repeat the category links with post counts and link to evergreen articles supported by readership data. Offer a phone action for readers who need help.' },
            cta: { title: 'Final CTA and footer', guidance: 'Offer the next useful action and keep the blog linked from the footer. Use Blog and ItemList for the index and BlogPosting on each article.' },
        }),
        checks: [
            'Keep the title under 60 characters and give the index a descriptive H1 with topic and audience.',
            'Verify that five to eight categories are crawlable and that article cards lead to published posts.',
            'Use plain pagination links, distinct titles, and self-referencing canonicals on page 2 onward.',
            'Confirm the featured guide is current and schedule its quarterly rotation.',
            mobileCheck,
        ],
    },
    {
        id: 'blog-post',
        name: 'Blog post',
        intent: 'Answer a specific informational query',
        useWhen: 'An article can answer a specific question and link readers to relevant services and related reading.',
        avoidWhen: 'Visitors are choosing or booking a service. Use the core service page to address that intent.',
        urlPattern: '/blog/[keyword-slug]/',
        titlePattern: '[PRIMARY KEYWORD] (include [PRIMARY CITY] for local intent)',
        metaRule: '150–155 characters. Preview the answer and give the reader a reason to click.',
        schema: ['BlogPosting', 'FAQPage'],
        researched: false,
        primaryLink: 'Link to the matching service page once per section with a service and city anchor where relevant. Link to two or three related articles, preferably in the same category, and to the author page.',
        sections: pagePlaybookSections('blog-post', {
            hero: { title: 'Article hero, byline, and featured image', guidance: 'Use one H1 matching the search intent. Show a named author with credentials, a licensed reviewer, and published and updated dates.' },
            takeaways: { title: 'Key takeaways', guidance: 'Give the direct answer near the top and match the wording of the question in the H1.' },
            contents: { title: 'Table of contents', guidance: 'Link each item to the corresponding descriptive H2 ID, including the FAQ.' },
            body: { title: 'Article body', guidance: 'Use an H2 for each main question and H3s within their parent section. Use a verified local detail where it helps, and link to the matching service page once per section.' },
            mid_cta: { title: 'Mid-article CTA', guidance: 'Place one call action where the reader is ready to ask for help.' },
            faq: { title: 'Frequently asked questions', guidance: 'Give visible answers in 40–60 words. Use FAQPage for the Q&A and BlogPosting with headline, author, datePublished, dateModified, image and publisher.' },
            author: { title: 'Author box', guidance: 'Reuse the byline identity and link to an author page with verified credentials and relevant profiles.' },
            sidebar: { title: 'Sidebar and related services', guidance: 'Route readers to related services or the business’s confirmed contact details.' },
            related: { title: 'Related articles', guidance: 'Link to topically close articles that answer a natural follow-up question.' },
            cta: { title: 'Final CTA and footer', guidance: 'Offer a clear next step after the article. Check any pricing or availability claims with the client.' },
        }),
        checks: [
            'Keep the title under 60 characters, lead with the primary keyword, and use a date-free keyword slug.',
            'Verify the author, reviewer, dates, featured image, and author page link.',
            'Test the table of contents anchors, the service link in each section, and the related article links.',
            'Check that the structured data matches the visible article and FAQ.',
            mobileCheck,
        ],
    },
];

export function pagePlaybookById(value?: string): PagePlaybook {
    return PAGE_PLAYBOOKS.find(template => template.id === value) ?? PAGE_PLAYBOOKS[0];
}

export type PagePlaybookBriefInputs = { brand?: string; service?: string; city?: string };

function singleLine(value?: string): string {
    return (value ?? '').replace(/\s+/g, ' ').replace(/[\\`*_\[\]<>]/g, '').trim().slice(0, 90);
}

export function buildPagePlaybookBrief(template: PagePlaybook, inputs: PagePlaybookBriefInputs = {}): string {
    const brand = singleLine(inputs.brand) || '[Brand]';
    const service = singleLine(inputs.service) || '[Service]';
    const city = singleLine(inputs.city) || '[City]';
    const market = city.match(/^(.+),\s*(\S.*)$/);
    const patternCity = market?.[1].trim() || city;
    const state = market?.[2] ?? '[STATE]';
    const tokens: Record<string, string> = {
        'BUSINESS NAME': brand,
        'PRIMARY SERVICE': service,
        TRADE: service,
        'PAGE CITY': patternCity,
        'PRIMARY CITY': patternCity,
        STATE: state,
    };
    const fillPattern = (pattern: string) => pattern.replace(/\[([A-Z ]+)\]/g, (token, key: string) => tokens[key] ?? token);
    const references = TEMPLATE_REFERENCES[template.id];

    return [
        '# ' + template.name + ' brief',
        '',
        '- Brand: ' + brand,
        '- Service / primary trade: ' + service,
        '- City / market: ' + city,
        '- Proposed URL: ' + template.urlPattern + ' (adapt to the existing site architecture)',
        '- Title tag: ' + fillPattern(template.titlePattern),
        '- Meta description: ' + template.metaRule,
        '- Schema: ' + template.schema.join(', '),
        ...(template.wordCount ? ['- Word count: ' + template.wordCount + '+ words'] : []),
        '- Primary search intent: ' + template.intent,
        '- Primary CTA and destination: [Choose]',
        '- Proof assets and owner: [Verify]',
        '',
        '## Page structure',
        ...template.sections.flatMap((section, index) => [
            '',
            '### ' + (index + 1) + '. ' + fillPattern(section.title),
            section.guidance,
            '',
            ...section.slots.map(slot => {
                const source = PAGE_PLAYBOOK_SLOT_SOURCE_LABELS[slot.source];
                const label = slot.source === 'client' || slot.source === 'writer' ? source.toUpperCase() : source;
                return '- ' + slot.token + ' · ' + label + ' · ' + slot.guidance;
            }),
        ]),
        '',
        '## Links',
        template.primaryLink,
        '',
        ...(!template.checks.includes(PAGE_PLAYBOOK_UNIQUENESS_GUIDANCE) ? [PAGE_PLAYBOOK_UNIQUENESS_GUIDANCE, ''] : []),
        '## Pre-publication check',
        ...template.checks.map(check => '- [ ] ' + check),
        '- [ ] Validate titles, links, media, and mobile CTA behavior. Assign a reviewer.',
        '',
        '## Research to reference',
        ...(template.researched ? [
            'Observed public search listings on ' + RESEARCH_DATE + '; exact Google ranks, searcher location, and device were not verified.',
            ...references.map(ref => '- ' + ref.title + ': ' + ref.url + ' (query: ' + ref.query + ')'),
        ] : ['Not researched yet for this page type.']),
        '- Google helpful content guidance: ' + GOOGLE_HELPFUL_CONTENT,
        '- Google doorway abuse policy: ' + GOOGLE_DOORWAY_GUIDANCE,
        '',
        '## How to test',
        'Log the launch date. Compare Search Console query/landing-page data and relevant leads before and after launch using comparable periods. Record other site or campaign changes. A ranking observation is a reference, not evidence that the template caused the result.',
        '',
    ].join('\n');
}
