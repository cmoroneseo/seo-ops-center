// Usage: node scripts/page-playbooks/generate-registry.mjs /path/to/template-mapping.md
import { readFileSync, writeFileSync } from 'node:fs';
import { slotGuidance } from './slot-guidance.mjs';

const appendixTables = {
    'Location page': { id: 'location', count: 91 },
    'Service page': { id: 'service', count: 82 },
    'All services page': { id: 'services-hub', count: 69 },
    'Blog index': { id: 'blog-index', count: 54 },
    'Blog post': { id: 'blog-post', count: 57 },
};

const sourceCodes = {
    Setup: 'setup',
    'Setup (conditional)': 'setup_conditional',
    Brand: 'brand',
    System: 'system',
    'Writer/AI': 'writer',
    Client: 'client',
    'Client*': 'client',
};

const sharedSections = {
    Chrome: 'hero',
    Header: 'hero',
    'Header, footer, map': 'hero',
    'Top bar, header, hero, CTA, footer': 'hero',
    'Top bar, trust bar, CTA, footer': 'hero',
    'Top bar, trust bar, footer': 'hero',
    'Top bar, breadcrumb, H1, FAQ, footer': 'hero',
    'Top bar, H1, footer': 'hero',
    Page: 'hero',
    'Whole page': 'hero',
    Everywhere: 'hero',
    Footer: 'cta',
    'Final CTA': 'cta',
};

const appendixSections = {
    location: {
        'Hero eyebrow': 'hero',
        'H1, FAQ H2, nearby links, CTA, form': 'hero',
        Hero: 'hero',
        'Hero bullet': 'hero',
        'Quote form': 'hero',
        'Trust bar': 'trust',
        About: 'about',
        'About P3': 'about',
        'Services grid': 'services',
        'Why us': 'proof',
        'Hero, neighborhoods, FAQ, projects': 'coverage',
        Neighborhoods: 'coverage',
        Reviews: 'reviews',
        'Recent jobs': 'projects',
        FAQ: 'faq',
        'Nearby areas, footer': 'nearby',
    },
    service: {
        'Breadcrumb, H1, H2s, FAQ, CTA': 'hero',
        Hero: 'hero',
        'Hero proof line': 'hero',
        Form: 'hero',
        '1// The service': 'service',
        'What is included': 'service',
        Sidebar: 'service',
        '2// Warning signs': 'signs',
        '3// How it works': 'process',
        '4// Pricing': 'pricing',
        'Pricing table': 'pricing',
        'Brands we repair': 'brands',
        '5// Proof': 'reviews',
        '6// FAQ': 'faq',
        'Where we offer': 'coverage',
    },
    'services-hub': {
        'H1, FAQ, area links': 'hero',
        Hero: 'hero',
        'Category blocks + jump links': 'jump_links',
        'Category blocks': 'categories',
        'Category cards': 'categories',
        '4// Start with the symptom': 'routing',
        'Audience split': 'audiences',
        '5// Proof': 'reviews',
        '6// FAQ': 'faq',
        'Service areas': 'coverage',
    },
    'blog-index': {
        H1: 'hero',
        Hero: 'hero',
        'Filters + sidebar': 'categories',
        'Featured guide': 'featured',
        'Latest articles': 'articles',
        Cards: 'articles',
        Sidebar: 'sidebar',
    },
    'blog-post': {
        'Breadcrumb + label': 'hero',
        'H1 + breadcrumb': 'hero',
        Hero: 'hero',
        'Byline + author box': 'hero',
        Byline: 'hero',
        'Key takeaways': 'takeaways',
        'TOC + body': 'contents',
        Body: 'body',
        'Body (x4)': 'body',
        'Mid CTA': 'mid_cta',
        FAQ: 'faq',
        'Author box': 'author',
        Sidebar: 'sidebar',
        'Related articles': 'related',
    },
};

const sharedClientFacts = new Set([
    'phone', 'hours', 'license_number', 'warranty_terms', 'response_time', 'claim_upfront_pricing',
    'claim_same_day', 'hero_photo', 'review_text_1', 'review_text_2', 'review_text_3',
    'review_name_1', 'review_name_2', 'review_name_3', 'author_name',
]);
const clientScopedKeys = new Set([
    ...sharedClientFacts, 'business_name', 'street_address', 'address_zip', 'logo', 'accent', 'accent_deep',
    'fonts', 'main_nav', 'footer_services', 'trade', 'primary_city', 'google_rating', 'review_count',
]);
const requiredClientSlots = new Set([
    'phone', 'hours', 'neighborhood_1', 'neighborhood_2', 'author_name', 'author_credential',
    'reviewer_name', 'featured_image',
]);

function guidanceKey(key) {
    return key
        .replace(/^service_card_\d+_(name_link|desc)$/, 'service_card_$1')
        .replace(/^project_\d+_(photo|title|summary)$/, 'project_$1')
        .replace(/^brand_\d+$/, 'manufacturer_brand')
        .replace(/_\d+$/, '');
}

function slotScope(id, key, source) {
    if (clientScopedKeys.has(key)) return 'client';
    if (/^(page_city|state|nearby_city_|service_area_city_)/.test(key)) return 'location';
    if (key === 'primary_service' || key === 'service_photo') return 'service';
    if (source === 'client' && (id === 'location' || id === 'service')) return id;
    return 'page';
}

function slotToken(key, originalToken) {
    if (key === 'founding_year') return '[FOUNDED YEAR]';
    const serviceCard = key.match(/^service_card_(\d+)_name_link$|^service_card_name_link_(\d+)$/);
    if (serviceCard) return '[SERVICE CARD ' + (serviceCard[1] ?? serviceCard[2]) + ' NAME]';
    if (/^\[[A-Z][A-Z #\d]*\]$/.test(originalToken) && !['[CITY]', '[YEAR]', '[IMAGE]'].includes(originalToken)) {
        return originalToken;
    }
    return '[' + key.replaceAll('_', ' ').toUpperCase() + ']';
}

function makeSlot(id, slotId, originalToken, source) {
    const key = slotId === 'city' ? (id === 'location' ? 'page_city' : 'primary_city') : slotId;
    const guidance = slotGuidance[key] ?? slotGuidance[guidanceKey(key)];
    if (!guidance) throw new Error('No neutral guidance for ' + id + '/' + key);
    const required = source === 'client' ? requiredClientSlots.has(key) :
        source !== 'setup_conditional' && !/^(nearby_city_|service_area_city_|most_read_)/.test(key);
    return {
        key,
        token: slotToken(key, originalToken),
        source,
        ...(source === 'client' ? { factKey: key } : {}),
        scope: slotScope(id, key, source),
        required,
        guidance,
    };
}

function readAppendix(markdown) {
    const appendix = markdown.split(/^## Appendix: slot tables.*$/m)[1];
    if (!appendix) throw new Error('Missing slot tables appendix');
    const tables = new Map();
    let table;
    for (const line of appendix.split(/\r?\n/)) {
        const heading = line.match(/^#### Slot table: (.*) \((\d+) slots\)\s*$/);
        if (heading) {
            const [, name, count] = heading;
            const expected = appendixTables[name];
            if (!expected || expected.count !== Number(count) || tables.has(expected.id)) {
                throw new Error('Unexpected slot table: ' + line);
            }
            table = { ...expected, keys: new Set(), sections: new Map() };
            tables.set(table.id, table);
            continue;
        }
        if (!/^\|\s*\d/.test(line)) continue;
        const row = line.match(/^\|\s*(\d+)\s*\|\s*`([a-z0-9_]+)`\s*\|\s*([^|]+?)\s*\|\s*(.*?)\s*\|\s*([^|]+?)\s*\|.*\|\s*$/);
        if (!row || !table) throw new Error('Unexpected slot row: ' + line);
        const [, ordinal, slotId, appendixSection, token, appendixSource] = row;
        if (Number(ordinal) !== table.keys.size + 1 || table.keys.has(slotId)) {
            throw new Error('Duplicate or out-of-order slot: ' + table.id + '/' + slotId);
        }
        const section = appendixSections[table.id][appendixSection] ?? sharedSections[appendixSection];
        const source = sourceCodes[appendixSource];
        if (!section || !source) throw new Error('Unknown section or source: ' + line);
        const slots = table.sections.get(section) ?? [];
        slots.push(makeSlot(table.id, slotId, token, source));
        table.sections.set(section, slots);
        table.keys.add(slotId);
    }

    for (const { id, count } of Object.values(appendixTables)) {
        if (tables.get(id)?.keys.size !== count) throw new Error('Expected ' + count + ' slots for ' + id);
    }
    return tables;
}

function renderSlots(tables) {
    return [
        '// Generated by scripts/page-playbooks/generate-registry.mjs from the round-one template mapping appendix.',
        '// Edit the generator or its guidance and regenerate this file.',
        "import type { PagePlaybookId, PagePlaybookSlot } from './types';",
        '',
        'export const PAGE_PLAYBOOK_SLOTS = {',
        ...[...tables.values()].flatMap(({ id, sections }) => [
            '    ' + JSON.stringify(id) + ': {',
            ...[...sections].flatMap(([section, slots]) => [
                '        ' + section + ': [',
                ...slots.map(slot => {
                    const properties = Object.entries(slot).map(([key, value]) => key + ': ' + JSON.stringify(value));
                    return '            { ' + properties.join(', ') + ' },';
                }),
                '        ],',
            ]),
            '    },',
        ]),
        '} satisfies Record<PagePlaybookId, Record<string, readonly PagePlaybookSlot[]>>;',
        '',
    ].join('\n');
}

const mappingPath = process.argv[2];
if (!mappingPath) throw new Error('Usage: node scripts/page-playbooks/generate-registry.mjs /path/to/template-mapping.md');
const tables = readAppendix(readFileSync(mappingPath, 'utf8'));
writeFileSync(new URL('../../lib/page-templates/slots.generated.ts', import.meta.url), renderSlots(tables));
