import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';

const root = new URL('../..', import.meta.url);

function useFixtureEnv(t: TestContext, env: NodeJS.ProcessEnv) {
    const originalEnv = process.env;
    t.after(() => { process.env = originalEnv; });
    process.env = env;
}

test('robots allow marketing crawls, block app routes, and advertise the canonical sitemap', async t => {
    const { default: robotsRoute } = await import('../../app/robots.ts');
    const { default: sitemap } = await import('../../app/sitemap.ts');
    useFixtureEnv(t, {});
    const robots = robotsRoute();
    assert.equal(robots.sitemap, 'https://seo-ops-center.vercel.app/sitemap.xml');
    assert.equal(sitemap()[0]?.url, 'https://seo-ops-center.vercel.app/');
    const rules = [robots.rules].flat().find(rule => rule.userAgent === '*');
    assert.ok(rules);
    assert.ok([rules.allow].flat().includes('/'));
    for (const path of [
        '/api/', '/agency', '/approvals', '/client-portal', '/dashboard', '/deliverables',
        '/planner', '/reports', '/settings', '/tasks', '/timesheets', '/training', '/workspace',
        '/portal', '/review', '/r/', '/ir/', '/events', '/roadmap', '/auth', '/dev',
    ]) {
        assert.ok([rules.disallow].flat().includes(path), path);
    }
    for (const path of ['/privacy', '/terms']) {
        assert.ok(![rules.disallow].flat().includes(path), `${path} must be crawlable for noindex`);
    }
});

test('the sitemap lists only indexable marketing pages and both metadata routes honor the configured origin', async t => {
    const { default: robots } = await import('../../app/robots.ts');
    const { default: sitemap } = await import('../../app/sitemap.ts');
    useFixtureEnv(t, { NEXT_PUBLIC_SITE_URL: 'https://seo.example.test/' });
    assert.equal(robots().sitemap, 'https://seo.example.test/sitemap.xml');
    assert.deepEqual(sitemap().map(({ url }) => url).sort(), [
        'https://seo.example.test/',
        'https://seo.example.test/tools/roi-calculator',
        'https://seo.example.test/vs/general-pm-comparison',
    ]);
});

for (const path of ['privacy', 'terms']) {
    test(`/${path} is a clearly labeled, noindex legal draft with placeholders`, () => {
        const page = readFileSync(new URL(`app/(marketing)/${path}/page.tsx`, root), 'utf8');
        assert.match(page, /DRAFT — pending legal review\. This text is not yet in effect\./);
        assert.match(page, /robots:\s*{\s*index:\s*false/);
        for (const placeholder of ['[Company legal name]', '[Contact email]', '[Effective date]']) {
            assert.ok(page.includes(placeholder), placeholder);
        }
        if (path === 'terms') assert.ok(page.includes('[Governing law jurisdiction]'));
        assert.doesNotMatch(page, /Marketing Empire Group|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i);
    });
}

test('signup links to both legal drafts in the consent text below submit', () => {
    const signup = readFileSync(new URL('app/(auth)/signup/page.tsx', root), 'utf8');
    const consent = signup.match(/type="submit"[\s\S]*?<\/button>\s*<p[^>]*>([\s\S]*?)<\/p>/)?.[1];
    assert.ok(consent, 'Consent paragraph must follow the submit button');
    assert.match(consent, /By creating an account you agree to the/);
    assert.match(consent, /<Link href="\/terms"[^>]*>Terms<\/Link>/);
    assert.match(consent, /<Link href="\/privacy"[^>]*>Privacy Policy<\/Link>/);
    assert.doesNotMatch(consent, /\btarget=/);
});
