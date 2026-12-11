import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import sharp from 'sharp';
import { buildPagePlaybookBrief, PAGE_PLAYBOOKS, pagePlaybookById } from './templates.ts';
import { GOOGLE_DOORWAY_GUIDANCE, GOOGLE_HELPFUL_CONTENT, TEMPLATE_REFERENCES } from './evidence.ts';
import { PAGE_PLAYBOOK_EXAMPLES, type PagePlaybookExampleView } from './examples.ts';
import { legacyPagePlaybookRedirect } from './legacy-redirect.ts';
import { FOOTER_LINKS } from '../nav/staff-shell.ts';

const registrySource = readFileSync(new URL('./templates.ts', import.meta.url), 'utf8');
const noIndustrySample = /\bHVAC\b|\bAC (repair|installation|maintenance)\b|air[- ]condition|furnace|heating repair|warm air|maintenance plan/i;
const expectedIds = ['location', 'service', 'services-hub', 'blog-index', 'blog-post'];
const flooringInputs = { brand: 'Demo Flooring Co', service: 'Hardwood floor installation', city: 'Example City, TX' };

test('registry covers five page types and each appendix slot exactly once', () => {
    assert.deepEqual(PAGE_PLAYBOOKS.map(template => template.id), expectedIds);
    assert.doesNotMatch(registrySource, /service-page|city-page|service-in-city/);
    const counts = PAGE_PLAYBOOKS.map(template => {
        const slots = template.sections.flatMap(section => section.slots);
        assert.equal(new Set(slots.map(slot => slot.key)).size, slots.length, template.id);
        assert.equal(template.sections[0].kind, 'hero');
        assert.equal(template.sections.at(-1)?.kind, 'cta');
        assert(template.useWhen && template.avoidWhen);
        assert(template.checks.length >= 3);
        assert(template.checks.includes('No horizontal scroll at a 390 px viewport'));
        for (const slot of slots) {
            assert.doesNotMatch(slot.token, /^\[(CITY|YEAR)\]$/);
            assert(slot.guidance);
        }
        assert.equal(slots.find(slot => slot.key === 'copyright_year')?.token, '[COPYRIGHT YEAR]');
        const location = template.id === 'location';
        assert.equal(slots.find(slot => slot.key === (location ? 'page_city' : 'primary_city'))?.token,
            location ? '[PAGE CITY]' : '[PRIMARY CITY]');
        if (location) assert.equal(slots.find(slot => slot.key === 'founding_year')?.token, '[FOUNDED YEAR]');
        return slots.length;
    });
    assert.deepEqual(counts, [91, 82, 69, 54, 57]);
    assert.equal(counts.reduce((sum, count) => sum + count, 0), 353);
});

test('exactly fifteen client facts are shared across page types', () => {
    const templatesByFact = new Map<string, Set<string>>();
    for (const template of PAGE_PLAYBOOKS) {
        for (const { factKey, source } of template.sections.flatMap(section => section.slots)) {
            if (!factKey) continue;
            assert.equal(source, 'client');
            const ids = templatesByFact.get(factKey) ?? new Set<string>();
            ids.add(template.id);
            templatesByFact.set(factKey, ids);
        }
    }
    const repeated = [...templatesByFact].filter(([, ids]) => ids.size >= 2).map(([key]) => key).sort();
    assert.deepEqual(repeated, [
        'phone', 'hours', 'license_number', 'warranty_terms', 'response_time',
        'claim_upfront_pricing', 'claim_same_day', 'hero_photo', 'review_text_1',
        'review_text_2', 'review_text_3', 'review_name_1', 'review_name_2', 'review_name_3', 'author_name',
    ].sort());
});

test('service and location preserve publication and doorway guardrails', () => {
    const location = pagePlaybookById('location');
    const service = pagePlaybookById('service');
    for (const sentence of [
        'Record genuine local evidence before requesting publication.',
        'Do not add a fictitious address, office, or city-specific promise.',
        'Have a reviewer compare neighboring pages for meaningful differences beyond place names.',
        'Verify whether the query requires its own page rather than a better service or city hub.',
        'Keep only evidence and advice genuinely relevant to this service and market.',
        'Check the existing URLs and internal links to avoid unnecessary intent overlap.',
    ]) assert(location.checks.includes(sentence), sentence);
    assert.match(location.avoidWhen, /only the city name changes/);
    assert.match(location.primaryLink, /Do not create every service × city combination/);
    assert(location.checks.some(check => /client.*Locally owned.*\[PAGE CITY\].*\[FOUNDED YEAR\].*Same-day.*Upfront pricing.*before publication/i.test(check)));
    const localSlots = location.sections.flatMap(section => section.slots);
    for (const key of ['claim_locally_owned', 'founding_year', 'claim_same_day', 'claim_upfront_pricing']) {
        assert.equal(localSlots.find(slot => slot.key === key)?.source, 'client');
    }
    for (const sentence of [
        'H1, title tag, slug, and primary CTA reflect the same service.',
        'Explain pricing factors without inventing ranges, guarantees, or turnaround.',
        'Verify photo rights, describe informative images in alt text, and test call/form actions.',
    ]) assert(service.checks.includes(sentence), sentence);
    assert.equal(service.avoidWhen, 'People are looking for a provider in one city across several services. Use a city hub instead.');
    assert.equal(service.primaryLink, 'Link to the service-area hub or relevant cities, related services, and a contact or quote page as naturally as possible.');
});

test('research keeps six distinct HTTPS sources and identifies unresearched page types', () => {
    assert.deepEqual(Object.keys(TEMPLATE_REFERENCES).sort(), expectedIds.toSorted());
    const refs = Object.values(TEMPLATE_REFERENCES).flat();
    assert.equal(refs.length, 6);
    assert.equal(new Set(refs.map(ref => new URL(ref.url).hostname)).size, 6);
    assert.equal(TEMPLATE_REFERENCES.location.length, 4);
    assert.equal(TEMPLATE_REFERENCES.service.length, 2);
    for (const template of PAGE_PLAYBOOKS) {
        const references = TEMPLATE_REFERENCES[template.id];
        assert.equal(template.researched, template.id === 'location' || template.id === 'service');
        assert.equal(template.researched, references.length > 0);
        for (const ref of references) {
            assert.equal(new URL(ref.url).protocol, 'https:');
            assert(ref.query && ref.pattern && ref.caveat);
        }
    }
});

test('old bookmarks redirect and an unknown selection falls back to the location page playbook', () => {
    assert.equal(legacyPagePlaybookRedirect('service-page'), '/page-templates?template=service');
    assert.equal(legacyPagePlaybookRedirect('city-page'), '/page-templates?template=location');
    assert.equal(legacyPagePlaybookRedirect('service-in-city'), '/page-templates?template=location&from=service-in-city');
    for (const param of ['location', 'bogus', '__proto__', undefined, ['city-page']]) {
        assert.equal(legacyPagePlaybookRedirect(param), null);
    }
    assert.equal(pagePlaybookById('bogus').id, 'location');
    const page = readFileSync(new URL('../../app/(dashboard)/page-templates/page.tsx', import.meta.url), 'utf8');
    assert.match(page, /import \{ redirect \} from 'next\/navigation'/);
    assert.match(page, /legacyPagePlaybookRedirect\(template\)/);
    assert.match(page, /\bredirect\(/);
});

test('each flooring brief stays industry-neutral outside the labelled research section', () => {
    assert.doesNotMatch(registrySource, noIndustrySample);
    assert.doesNotMatch(readFileSync(new URL('./slots.generated.ts', import.meta.url), 'utf8'), noIndustrySample);
    for (const template of PAGE_PLAYBOOKS) {
        const brief = buildPagePlaybookBrief(template, flooringInputs);
        const researchSection = brief.match(/^## Research to reference\n[\s\S]*?(?=^## )/m);
        assert(researchSection, template.id);
        assert.doesNotMatch(brief.replace(researchSection[0], ''), noIndustrySample, template.id);
        if (!template.researched) assert.match(researchSection[0], /Not researched yet for this page type\./);
    }
});

test('brief includes SEO rules, marked slot sources, checks, links, and the testing plan', () => {
    const brief = buildPagePlaybookBrief(pagePlaybookById('location'), flooringInputs);
    assert.match(brief, /Title tag: Hardwood floor installation in Example City, TX \| Demo Flooring Co/);
    assert.match(brief, /Meta description: 150–155 characters/);
    assert.match(brief, /Proposed URL: \/service-areas\/\[city-slug\]\//);
    assert.match(brief, /^## Links$/m);
    assert.match(brief, /^## Pre-publication check$/m);
    assert.match(brief, /Validate titles, links, media, and mobile CTA behavior\. Assign a reviewer\./);
    assert.match(brief, /Do not create every service × city combination/);
    assert.match(brief, /one page playbook per template, service, and location/i);
    assert.match(brief, /- \[PHONE\] · NEEDS CLIENT · /);
    assert.match(brief, /- \[HERO SUBHEAD\] · WRITER · /);
    assert.match(brief, /exact Google ranks/);
    assert(brief.includes(GOOGLE_DOORWAY_GUIDANCE));
    assert(brief.includes(GOOGLE_HELPFUL_CONTENT));
    assert(brief.includes('## How to test\nLog the launch date. Compare Search Console query/landing-page data and relevant leads before and after launch using comparable periods. Record other site or campaign changes. A ranking observation is a reference, not evidence that the template caused the result.'));
});

test('brief escapes the same input characters and collapses newlines without injecting markdown', () => {
    const template = pagePlaybookById('service');
    const brief = buildPagePlaybookBrief(template, { brand: ' Demo\n## Note [link] *bold* <tag> ', service: '   ' });
    assert.match(brief, /^- Brand: Demo ## Note link bold tag$/m);
    assert.doesNotMatch(brief, /^## Note$/m);
    assert.match(brief, /Title tag: \[Service\] in \[City\], \[STATE\]/);
    assert.match(buildPagePlaybookBrief(template), /Brand: \[Brand\]/);
});

test('staff navigation links to Page Playbooks and copy and download share the brief builder', () => {
    const link = FOOTER_LINKS.find(item => item.id === 'page-templates');
    assert.equal(link?.label, 'Page Playbooks');
    assert.equal(link?.href, '/page-templates');
    const view = readFileSync(new URL('../../app/(dashboard)/page-templates/PagePlaybookLibrary.tsx', import.meta.url), 'utf8');
    assert.match(view, /navigator\.clipboard\.writeText\(buildPagePlaybookBrief\(template, inputs\)\)/);
    assert.match(view, /new Blob\(\[buildPagePlaybookBrief\(template, inputs\)\]/);
});

test('all round-one previews ship as lightweight WebPs with accurate sizes', async () => {
    const directory = new URL('../../public/page-template-examples/', import.meta.url);
    const files: string[] = [];
    for (const template of PAGE_PLAYBOOKS) {
        const example = PAGE_PLAYBOOK_EXAMPLES[template.id];
        assert(example.title && example.takeaway);
        assert(example.sizes.mobile.width < example.sizes.desktop.width);
        for (const view of ['desktop', 'mobile'] satisfies PagePlaybookExampleView[]) {
            const file = template.id + '-' + view + '.webp';
            files.push(file);
            const bytes = readFileSync(new URL(file, directory));
            const { format, width, height } = await sharp(bytes).metadata();
            assert.equal(format, 'webp');
            assert.deepEqual({ width, height }, example.sizes[view]);
            assert(bytes.length < 300_000, 'Keep each preview under 300 kB.');
        }
        assert(example.sizes.desktop.width <= 1280);
    }
    assert.deepEqual(readdirSync(directory).filter(file => file.endsWith('.webp')).sort(), files.sort());
});
