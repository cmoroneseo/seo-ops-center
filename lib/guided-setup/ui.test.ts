import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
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

test('enabled banner links to the wizard and can be dismissed', async t => {
    const { root, container } = mount(t);
    t.mock.method(globalThis, 'fetch', async () => Response.json({ enabled: true, progress }));
    await act(async () => root.render(createElement(GuidedSetupBanner, { clientId })));
    assert.match(container.textContent ?? '', /Finish setup 1 of 5/);
    assert.equal(container.querySelector('a')?.getAttribute('href'), `/workspace/${clientId}/setup`);
    const dismiss = container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss setup banner"]');
    assert.ok(dismiss);
    act(() => dismiss.click());
    assert.equal(container.innerHTML, '');
});

test('wizard links to existing setup tools and skips steps within the open wizard', async t => {
    const { root, container } = mount(t);
    await act(async () => root.render(createElement(GuidedSetupWizard, { clientId, googleAccess, steps: progress.steps })));
    assert.equal(container.querySelectorAll('nav li').length, 5);
    assert.equal(container.querySelector('h2')?.textContent, 'Connect tracking');
    assert.match(container.textContent ?? '', /Google Tag Manager is optional/);
    for (const setup of ['search-console', 'ga4', 'gtm']) {
        assert.ok(container.querySelector(`a[href="/workspace/${clientId}?tab=integrations&setup=${setup}"]`));
    }

    function click(label: string) {
        const button = [...container.querySelectorAll('button')].find(item => item.textContent?.startsWith(label));
        assert.ok(button, label);
        act(() => button.click());
    }
    click('Skip');
    assert.match(container.querySelector('nav')?.textContent ?? '', /Connect trackingSkipped/);
    assert.ok(container.querySelector(`a[href="/workspace/${clientId}?tab=topical-map&setup=keywords"]`));
    click('Continue');
    assert.equal(container.querySelector('h2')?.textContent, 'Team workspace');
    assert.match(container.querySelector('section')?.textContent ?? '', /Coming soon/);
});
