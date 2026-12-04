import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildTemplateBrief, PAGE_TEMPLATES, pageTemplateById } from './templates.ts';
import { TEMPLATE_REFERENCES } from './evidence.ts';
import { TEMPLATE_EXAMPLES, type TemplateExampleView } from './examples.ts';
import { FOOTER_LINKS } from '../nav/staff-shell.ts';

test('three reusable wireframes cover distinct service and local intents', () => {
    assert.deepEqual(PAGE_TEMPLATES.map(t => t.id), ['service-page', 'city-page', 'service-in-city']);
    assert.equal(pageTemplateById('bogus').id, 'service-page');
    for (const t of PAGE_TEMPLATES) {
        assert.equal(t.sections[0].kind, 'hero');
        assert.equal(t.sections.at(-1)?.kind, 'cta');
        assert(t.sections.some(s => s.kind === 'proof' && !s.optional));
        assert(t.checks.length >= 3);
    }
    assert(PAGE_TEMPLATES[1].sections.findIndex(s => s.kind === 'intro') < PAGE_TEMPLATES[1].sections.findIndex(s => s.kind === 'grid'));
    assert.equal(PAGE_TEMPLATES[2].sections[1].kind, 'proof');
    assert.match(PAGE_TEMPLATES[2].avoidWhen, /only the city name changes/);
});

test('every wireframe cites two distinct HTTPS examples with exact search queries', () => {
    const refs = Object.values(TEMPLATE_REFERENCES).flat();
    assert.equal(new Set(refs.map(ref => new URL(ref.url).hostname)).size, 6);
    for (const template of PAGE_TEMPLATES) {
        assert.equal(TEMPLATE_REFERENCES[template.id].length, 2);
        for (const ref of TEMPLATE_REFERENCES[template.id]) {
            assert.equal(new URL(ref.url).protocol, 'https:');
            assert(ref.query && ref.pattern && ref.caveat);
        }
    }
});

test('the export substitutes useful placeholders without inventing rank or bypassing local checks', () => {
    const city = buildTemplateBrief(pageTemplateById('city-page'), { brand: 'Demo HVAC\n## Note', service: 'Air conditioning', city: 'Murrieta' });
    assert.match(city, /Brand: Demo HVAC ## Note/);
    assert.doesNotMatch(city, /^## Note$/m);
    assert.match(city, /Recent work near Murrieta/);
    assert.match(city, /genuine local evidence/);
    assert.match(city, /exact Google ranks/);
    assert.ok(city.split(/\s+/).some(token => {
        try {
            const url = new URL(token);
            return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname === 'staigerplumbing.org';
        } catch {
            return false;
        }
    }));
    assert.match(city, /Title tag:/);
    assert.match(city, /Pre-publication/);
    const service = buildTemplateBrief(pageTemplateById(), { city: 'Not needed' });
    assert.doesNotMatch(service, /Not needed/);
    assert.match(service, /\[Service\] by \[Brand\]/);
});

test('library is linked in the shared staff navigation and uses the same brief for copy and download', () => {
    assert(FOOTER_LINKS.some(link => link.href === '/page-templates'));
    const view = readFileSync(new URL('../../app/(dashboard)/page-templates/PageTemplateLibrary.tsx', import.meta.url), 'utf8');
    assert.match(view, /navigator\.clipboard\.writeText\(buildTemplateBrief\(template, inputs\)\)/);
    assert.match(view, /new Blob\(\[buildTemplateBrief\(template, inputs\)\]/);
    assert.match(view, /aria-pressed=\{view === 'mobile'\}/);
});

test('all templates ship distinct lightweight artwork for desktop and mobile', () => {
    for (const template of PAGE_TEMPLATES) {
        const example = TEMPLATE_EXAMPLES[template.id];
        assert(example.title && example.takeaway);
        assert(example.sizes.mobile.width < example.sizes.desktop.width);
        for (const view of ['desktop', 'mobile'] satisfies TemplateExampleView[]) {
            const asset = new URL('../../public/page-template-examples/' + template.id + '-' + view + '.webp', import.meta.url);
            const bytes = readFileSync(asset);
            assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
            assert(bytes.length < 300_000, 'Keep each preview under 300 kB.');
        }
    }
});
