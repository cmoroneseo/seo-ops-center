import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { middleware } from '../../middleware';

test('middleware carries safe page destinations through login', async t => {
    const originalEnv = process.env;
    t.after(() => { process.env = originalEnv; });
    process.env = {
        NODE_ENV: 'development',
        NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.example.test',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture',
    };

    const user = { id: 'staff-fixture' };
    const fetch = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
        const url = new URL(input instanceof Request ? input.url : input);
        assert.equal(url.origin, 'https://supabase.example.test');
        switch (url.pathname) {
            case '/auth/v1/user': return Response.json(user);
            case '/rest/v1/organization_members': return Response.json([{ organization_id: 'fixture' }]);
            case '/rest/v1/client_portal_contacts': return Response.json([]);
            default: return assert.fail('Unexpected Supabase request');
        }
    });

    for (const [path, location, method = 'GET'] of [
        ['/clients/123/tasks?x=1', '/login?next=%2Fclients%2F123%2Ftasks%3Fx%3D1'],
        ['/tasks', '/login?next=%2Ftasks', 'HEAD'],
        ['/tasks', '/login', 'POST'],
        ['/dashboard', '/login'],
        ['/api/tasks?x=1', '/login'],
        ['/portal/plan', '/portal/login?next=%2Fportal%2Fplan'],
        ['/%2f%2fevil.test', '/login'],
    ]) {
        const response = await middleware(new NextRequest('https://seo.test' + path, { method }));
        assert.equal(response.status, 307, path);
        assert.equal(response.headers.get('location'), 'https://seo.test' + location, path);
    }
    const unauthorized = await middleware(new NextRequest('https://seo.test/api/client-portal/plan'));
    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.headers.get('location'), null);
    const scopedReconcileUrl = 'https://seo.test/api/integrations/basecamp/reconcile-scope';
    const scoped = await middleware(new NextRequest(scopedReconcileUrl, { method: 'POST' }));
    assert.equal(scoped.status, 401);
    assert.equal(scoped.headers.get('location'), null);
    const bot = await middleware(new NextRequest(scopedReconcileUrl, {
        method: 'POST', headers: { authorization: 'Bearer seo_bot_fixture' },
    }));
    assert.equal(bot.status, 403);
    assert.equal(fetch.mock.callCount(), 0);

    for (const [path, location] of [
        ['/login?next=%2Ftasks%3Ffilter%3Dall%23open', '/tasks?filter=all#open'],
        ['/login?next=%2F%2Fevil.test', '/dashboard'],
        ['/login', '/dashboard'],
        ['/signup?next=%2Ftasks', '/dashboard'],
    ]) {
        const request = new NextRequest('https://seo.test' + path);
        request.cookies.set('sb-supabase-auth-token', JSON.stringify({
            access_token: 'fixture-access-token',
            refresh_token: 'fixture-refresh-token',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user,
        }));
        const response = await middleware(request);
        assert.equal(response.status, 307, path);
        assert.equal(response.headers.get('location'), 'https://seo.test' + location, path);
    }
    assert.equal(fetch.mock.callCount(), 12);
});
