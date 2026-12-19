import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { PageLaunchComparison } from '../../components/approved/PageLaunchComparison.tsx';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const host = 'example-hvac.test';
const trackedPages = [
    { title: 'Heating', path: '/services/heating' },
    { title: 'Cooling', path: '/services/cooling' },
];

function mount(t: TestContext) {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'http://localhost/workspace/client-1',
        pretendToBeVisual: true,
    });
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
        localStorage: globalThis.localStorage,
        HTMLElement: globalThis.HTMLElement,
    };
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    globalThis.localStorage = dom.window.localStorage;
    globalThis.HTMLElement = dom.window.HTMLElement;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        container.remove();
        dom.window.close();
        globalThis.window = previous.window;
        globalThis.document = previous.document;
        globalThis.localStorage = previous.localStorage;
        globalThis.HTMLElement = previous.HTMLElement;
    });
    return { container, root };
}

function panel() {
    return createElement(PageLaunchComparison, {
        clientId: 'client-1',
        userId: 'user-1',
        siteHost: host,
        trackedPages,
    });
}

async function render(root: Root) {
    await act(async () => {
        root.render(panel());
    });
}

function clickTrack(container: HTMLElement) {
    const button = [...container.querySelectorAll('button')].find(item => item.textContent === 'Track page performance');
    assert.ok(button);
    button.click();
}

test('tracking loads page results once and keeps missing Search Console data off zero', async t => {
    const { container, root } = mount(t);
    let release: (value: Response) => void = () => undefined;
    t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL) => {
        assert.match(String(input), /\/api\/search-reporting\/url-results\?clientId=client-1/);
        return new Promise<Response>(resolve => { release = resolve; });
    });

    await render(root);
    assert.equal(container.querySelectorAll('h2').length, 1);
    await act(async () => { clickTrack(container); });
    assert.match(container.textContent ?? '', /Loading page results/);
    await act(async () => {
        release(Response.json({
            connected: true,
            pages: [
                { id: 'heat', url: 'https://www.example-hvac.test/services/heating', goLive: '2026-10-08' },
            ],
            byId: {
                heat: {
                    kind: 'measured',
                    clicks: 12,
                    impressions: 340,
                    position: 4.2,
                    queries: [{ query: 'heater repair', clicks: 8, impressions: 90 }],
                    comparison: null,
                },
            },
        }));
        await new Promise(resolve => setTimeout(resolve, 20));
    });

    assert.equal(container.querySelectorAll('h2').length, 1);
    assert.match(container.textContent ?? '', /Published 2026-10-08/);
    assert.match(container.textContent ?? '', /Organic clicks/);
    assert.match(container.textContent ?? '', /12/);
    assert.match(container.textContent ?? '', /heater repair/);
    assert.match(container.textContent ?? '', /Add this URL and its publication date/);
    assert.equal(container.textContent?.includes('Published 2026-10-09'), false);
    const cooling = [...container.querySelectorAll('section')].find(section => section.textContent?.includes('Cooling'));
    assert.ok(cooling);
    assert.equal(cooling.textContent?.includes('0'), false);
    assert.equal(container.textContent?.includes('Loading page results'), false);
});

test('a finished task without a live URL is not labeled published, and a missing check is not shown as zero', async t => {
    const { container, root } = mount(t);
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        connected: true,
        pages: [
            { id: 'heat', url: 'https://www.example-hvac.test/services/heating', goLive: '2026-10-08' },
        ],
        byId: {},
    }));

    await render(root);
    await act(async () => { clickTrack(container); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

    const heating = [...container.querySelectorAll('section')].find(section => section.textContent?.includes('Heating'));
    const cooling = [...container.querySelectorAll('section')].find(section => section.textContent?.includes('Cooling'));
    assert.ok(heating && cooling);
    assert.match(heating.textContent ?? '', /Published 2026-10-08/);
    assert.match(heating.textContent ?? '', /Waiting for Search Console page results/);
    assert.equal(heating.textContent?.includes('Organic clicks'), false);
    assert.match(cooling.textContent ?? '', /Add this URL and its publication date/);
    assert.equal(cooling.textContent?.includes('Published'), false);
    assert.equal(cooling.textContent?.includes('0'), false);
});

test('a failed or redirected URL results response shows Try again instead of loading forever', async t => {
    const { container, root } = mount(t);
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls += 1;
        if (calls === 1) {
            return new Response('<html>Sign in</html>', {
                status: 200,
                headers: { 'content-type': 'text/html' },
            });
        }
        return Response.json({ connected: true, byId: {}, pages: [] });
    });

    await render(root);
    await act(async () => { clickTrack(container); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.match(container.textContent ?? '', /Page results could not load/);
    assert.equal(container.textContent?.includes('Loading page results'), false);

    const retry = [...container.querySelectorAll('button')].find(item => item.textContent === 'Try again');
    assert.ok(retry);
    await act(async () => { retry.click(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.match(container.textContent ?? '', /Add this URL and its publication date/);
    assert.equal(container.textContent?.includes('Page results could not load'), false);
});

test('a saved tracking choice restores after reload and still leaves the loading state', async t => {
    const { container, root } = mount(t);
    localStorage.setItem('seo-ops:tracked-service-pages:user-1:client-1', 'tracked');
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        connected: false,
        byId: {},
    }));

    await render(root);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.match(container.textContent ?? '', /Stop tracking on this device/);
    assert.match(container.textContent ?? '', /Connect Search Console to see search performance/);
    assert.equal(container.textContent?.includes('Loading page results'), false);
});
