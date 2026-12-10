import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { GuidedSetupBanner } from '../../components/guided-setup/GuidedSetupBanner.tsx';
import { GuidedSetupWizard } from '../../components/guided-setup/GuidedSetupWizard.tsx';
import { guidedSetupProgress } from './steps.ts';

const clientId = 'abcdef01-2345-4678-9abc-def012345678';
const googleAccess = { gsc: 'connected', ga4: 'pick', gtm: 'not-connected' } as const;
const progress = guidedSetupProgress({ googleAccess, keywords: ['roof repair'], rivals: ['example.com'] });

function mount(t: TestContext) {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test/' });
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.self = globalThis.window;
    globalThis.document = dom.window.document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as typeof globalThis & { React: typeof React }).React = React;
    const container = document.querySelector('#root')!;
    const root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        dom.window.close();
    });
    return { root, container };
}

test('banner stays hidden when the setup endpoint responds with 404 or fails', async t => {
    const { root, container } = mount(t);
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
    await act(async () => root.render(createElement(GuidedSetupBanner, { clientId })));
    assert.equal(fetch.mock.calls[0]?.arguments[0], `/api/clients/${clientId}/guided-setup`);
    assert.equal(container.innerHTML, '');

    fetch.mock.mockImplementation(async () => { throw new Error('Network error'); });
    await act(async () => root.render(createElement(GuidedSetupBanner, { clientId, key: 'retry' })));
    assert.equal(container.innerHTML, '');
});

test('enabled banner persists dismissal and stays hidden on a fresh load', async t => {
    const { root, container } = mount(t);
    let dismissedAt: string | null = null;
    t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
            assert.deepEqual(JSON.parse(String(init.body)), { action: 'dismiss' });
            dismissedAt = '2026-12-10T12:00:00Z';
            return Response.json({ skippedSteps: [], dismissedAt });
        }
        return Response.json({ enabled: true, progress, dismissedAt });
    });
    await act(async () => root.render(createElement(GuidedSetupBanner, { clientId })));
    assert.match(container.textContent ?? '', /Finish setup 1 of 5/);
    assert.equal(container.querySelector('a')?.getAttribute('href'), `/workspace/${clientId}/setup`);
    const dismiss = container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss setup banner"]');
    assert.ok(dismiss);
    await act(async () => dismiss.click());
    assert.ok(dismissedAt);
    assert.equal(container.innerHTML, '');
    await act(async () => root.render(createElement(GuidedSetupBanner, { clientId, key: 'reload' })));
    assert.equal(container.innerHTML, '');
});

test('wizard persists skip and unskip, including skip on the final step', async t => {
    const { root, container } = mount(t);
    const actions: unknown[] = [];
    const saved = new Set<string>();
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        assert.equal(url, `/api/clients/${clientId}/guided-setup`);
        assert.equal(init.method, 'POST');
        const action = JSON.parse(String(init.body));
        actions.push(action);
        if (action.action === 'skip') saved.add(action.step);
        else saved.delete(action.step);
        return Response.json({ skippedSteps: [...saved], dismissedAt: null });
    });
    const push = t.mock.fn();
    const router: AppRouterInstance = {
        back() {}, forward() {}, refresh() {}, hmrRefresh() {}, prefetch() {}, replace() {}, push,
    };
    await act(async () => root.render(createElement(AppRouterContext.Provider, { value: router },
        createElement(GuidedSetupWizard, { clientId, googleAccess, skippedSteps: [], clientKeywords: [], rivals: [] }),
    )));
    assert.equal(container.querySelectorAll('nav li').length, 5);
    assert.equal(container.querySelector('h2')?.textContent, 'Connect tracking');
    assert.match(container.textContent ?? '', /Google Tag Manager is optional/);
    for (const setup of ['search-console', 'ga4', 'gtm']) {
        assert.ok(container.querySelector(`a[href="/workspace/${clientId}?tab=integrations&setup=${setup}"]`));
    }

    async function click(label: string) {
        const button = [...container.querySelectorAll('button')].find(item => item.textContent?.startsWith(label));
        assert.ok(button, label);
        await act(async () => button.click());
    }
    await click('Skip');
    assert.deepEqual(actions, [{ action: 'skip', step: 'connect-tracking' }]);
    assert.match(container.querySelector('nav')?.textContent ?? '', /Connect trackingSkipped/);
    assert.ok(container.querySelector(`a[href="/api/clients/${clientId}/keywords/export?format=semrush"]`));
    assert.match(container.textContent ?? '', /Track in Search Console/);
    await click('Connect tracking');
    await click('Unskip');
    assert.deepEqual(actions.at(-1), { action: 'unskip', step: 'connect-tracking' });
    assert.match(container.querySelector('nav')?.textContent ?? '', /Connect trackingNot started/);
    await click('Turn on tools');
    assert.match(container.querySelector('section')?.textContent ?? '', /Coming soon/);
    await click('Skip');
    assert.deepEqual(actions.at(-1), { action: 'skip', step: 'turn-on-tools' });
    assert.equal(push.mock.calls[0]?.arguments[0], `/workspace/${clientId}?tab=overview`);
});

test('the wizard tracks selected shared keywords and updates progress on deactivation', async t => {
    const { root, container } = mount(t);
    const keyword = {
        id: '44444444-4444-4444-8444-444444444444', keyword: 'Roof repair',
        normalizedKey: 'roof repair', intent: 'local' as const, service: 'Roofing',
        location: 'Austin', priority: 1, source: 'manual' as const, active: true, tags: [],
    };
    const requests: unknown[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        requests.push([url, init.method, JSON.parse(String(init.body))]);
        return init.method === 'POST'
            ? Response.json({ ok: true, message: 'Tracked 1 keyword.' })
            : Response.json({ keyword: { ...keyword, active: false } });
    });
    const router: AppRouterInstance = {
        back() {}, forward() {}, refresh() {}, hmrRefresh() {}, prefetch() {}, replace() {}, push() {},
    };
    await act(async () => root.render(createElement(AppRouterContext.Provider, { value: router },
        createElement(GuidedSetupWizard, { clientId, googleAccess, skippedSteps: [], clientKeywords: [keyword], rivals: ['rival.example'] }),
    )));
    const nav = container.querySelector('nav');
    const step = [...nav!.querySelectorAll('button')].find(button => button.textContent?.includes('Keywords & competitors'));
    assert.match(step?.textContent ?? '', /Done/);
    await act(async () => step?.click());
    assert.match(container.querySelector('section')?.textContent ?? '', /Roofing · Austin · Priority 1/);
    assert.match(container.querySelector('section')?.textContent ?? '', /rival\.example/);
    const track = [...container.querySelectorAll('button')].find(button => button.textContent === 'Track in Search Console');
    assert.ok(track?.disabled);
    const select = container.querySelector<HTMLInputElement>('input[aria-label="Select Roof repair for tracking"]');
    assert.ok(select);
    await act(async () => select.click());
    assert.equal(track.disabled, false);
    await act(async () => track.click());
    assert.ok(container.querySelector(`a[href="/workspace/${clientId}?tab=rankings"]`));

    const deactivate = container.querySelector<HTMLButtonElement>('button[aria-label="Deactivate Roof repair"]');
    assert.ok(deactivate);
    await act(async () => deactivate.click());
    assert.match(step?.textContent ?? '', /Not started/);
    assert.deepEqual(requests, [
        [`/api/clients/${clientId}/keywords/promote`, 'POST', { ids: [keyword.id] }],
        [`/api/clients/${clientId}/keywords`, 'PATCH', { id: keyword.id, active: false }],
    ]);
});
