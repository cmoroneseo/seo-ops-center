import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import LoginPage from '../../app/(auth)/login/page';
import { createClient } from '../supabase/client';

test('password and Google sign-in use the validated destination from the login URL', async t => {
    const originalEnv = process.env;
    process.env = {
        NODE_ENV: 'development',
        NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.example.test',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture',
    };
    t.after(() => { process.env = originalEnv; });
    t.mock.method(globalThis, 'fetch', () => assert.fail('Login test must stay offline'));
    const auth = createClient()!.auth;
    await auth.initialize();
    t.mock.method(auth, 'signInWithPassword', async () => ({ error: null }));
    const oauth = t.mock.method(auth, 'signInWithOAuth', async () => ({ error: null }));

    const { window } = new JSDOM('<div id="root"></div>', { url: 'https://seo.test/login' });
    t.after(() => window.close());
    const location = { origin: window.location.origin, search: '', assign: t.mock.fn() };
    const browser = Object.create(window, { location: { value: location } });
    Object.assign(globalThis, { window: browser, document: window.document, self: window, React, IS_REACT_ACT_ENVIRONMENT: true });
    const container = window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
        for (const [next, destination, callback] of [
            ['/tasks?filter=all#open', '/tasks?filter=all#open', '?next=%2Ftasks%3Ffilter%3Dall%23open'],
            ['//evil.test', '/dashboard', ''],
        ]) {
            location.search = '?' + new URLSearchParams({ next });
            await act(async () => root.render(createElement(LoginPage, { key: next })));
            await act(async () => container.querySelector('form')!.dispatchEvent(
                new window.Event('submit', { bubbles: true, cancelable: true }),
            ));
            assert.deepEqual(location.assign.mock.calls.at(-1)?.arguments, [destination]);
            await act(async () => root.render(createElement(LoginPage, { key: 'oauth-' + next })));
            await act(async () => container.querySelector<HTMLButtonElement>('button[type="button"]')!.click());
            assert.deepEqual(oauth.mock.calls.at(-1)?.arguments, [{
                provider: 'google',
                options: { redirectTo: 'https://seo.test/auth/callback' + callback },
            }]);
        }
    } finally {
        await act(async () => root.unmount());
    }
});
