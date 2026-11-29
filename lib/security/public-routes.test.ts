import assert from 'node:assert/strict';
import test from 'node:test';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';

const sessionIndependentPaths = ['/privacy', '/terms', '/robots.txt', '/sitemap.xml'];

test('public routes include marketing, sign-in, legal, and crawler paths', async () => {
    const { isPublicRoute } = await import('./public-routes.ts');

    for (const path of [
        '/', '/login', '/signup', '/tools', '/tools/roi-calculator',
        '/vs', '/vs/general-pm-comparison', ...sessionIndependentPaths,
    ]) {
        assert.equal(isPublicRoute(path), true, path);
    }

    for (const path of [
        '/dashboard', '/workspace', '/privacy-admin', '/privacy/details',
        '/terms-of-sale', '/terms/../dashboard', '/robots.txt.bak', '/sitemap.xml/extra',
    ]) {
        assert.equal(isPublicRoute(path), false, path);
    }
});

test('Next middleware forwards all four new public paths without a configured session backend', async t => {
    const { config, middleware } = await import('../../middleware.ts');
    const originalEnv = process.env;
    t.after(() => { process.env = originalEnv; });
    process.env = { NODE_ENV: 'production' };
    t.mock.method(globalThis, 'fetch', () => assert.fail('Middleware must stay offline'));

    for (const path of sessionIndependentPaths) {
        const url = 'https://example.test' + path;
        assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url }), true, path);
        const response = await middleware(new NextRequest(url));
        assert.equal(response.headers.get('location'), null, path);
        assert.equal(response.headers.get('x-middleware-next'), '1', path);
    }
});
