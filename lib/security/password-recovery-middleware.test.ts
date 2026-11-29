import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { middleware } from '../../middleware';

test('signed-out visitors can request a reset and reach the update page fallback', async t => {
    t.mock.method(globalThis, 'fetch', () => assert.fail('Middleware test must stay offline'));
    // Use an isolated fixture so the normal auth gate runs instead of mock mode.
    const originalEnv = process.env;
    t.after(() => { process.env = originalEnv; });
    process.env = {
        NODE_ENV: 'development',
        NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.example.test',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture',
    };
    const request = (path: string) => new NextRequest('https://seo.test' + path);
    for (const path of ['/forgot-password', '/update-password']) {
        const response = await middleware(request(path));
        assert.equal(response.headers.get('x-middleware-next'), '1');
        assert.equal(response.headers.get('location'), null);
    }
    assert.equal((await middleware(request('/dashboard'))).headers.get('location'), 'https://seo.test/login');
});
