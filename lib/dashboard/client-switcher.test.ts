import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { ClientSwitcher } from '../../components/dashboard/ClientSwitcher.tsx';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.document = dom.window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; self?: typeof globalThis }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { self?: typeof globalThis }).self = globalThis;
if (!globalThis.requestIdleCallback) {
    globalThis.requestIdleCallback = (callback: IdleRequestCallback) => setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 0 } as IdleDeadline), 0) as unknown as number;
}
const elementPrototype = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
elementPrototype.attachEvent ??= () => undefined;
elementPrototype.detachEvent ??= () => undefined;

test('client switcher shows a placeholder until the client list finishes loading', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    function render(isLoading: boolean, selectedId: string | null, clients: React.ComponentProps<typeof ClientSwitcher>['clients'] = [], open = false) {
        act(() => {
            root.render(createElement(ClientSwitcher, {
                clients,
                isLoading,
                selectedId,
                recentIds: [],
                hrefFor: id => `/workspace/${id}`,
                onClear: () => undefined,
                open,
                onOpenChange: () => undefined,
            }));
        });
        const trigger = container.querySelector('button');
        assert.ok(trigger);
        return trigger;
    }

    try {
        const loading = render(true, 'client-1');
        assert.doesNotMatch(loading.textContent ?? '', /Unknown client|Not in this list|\?/);
        assert.equal(loading.getAttribute('aria-label'), 'Loading client');

        const loaded = render(false, 'client-1', [{ id: 'client-1', name: 'Demo Client', chip: 'Active' }]);
        assert.match(loaded.textContent ?? '', /Demo Client/);
        assert.doesNotMatch(loaded.textContent ?? '', /Unknown client/);
        assert.notEqual(loaded.getAttribute('aria-label'), 'Loading client');

        const clients = [{ id: 'client-1', name: 'Demo Client', chip: 'Active' }];
        assert.match(render(false, 'missing', clients).textContent ?? '', /Unknown client.*Not in this list/);
        assert.match(render(false, null, clients).textContent ?? '', /No client.*Agency home/);

        const empty = render(false, 'client-from-another-org', []);
        assert.match(empty.textContent ?? '', /No clients yet/);
        assert.doesNotMatch(empty.textContent ?? '', /Unknown client|Not in this list/);

        render(false, 'client-from-another-org', [], true);
        const add = container.querySelector('a[href="/workspace?addClient=1"]');
        assert.ok(add);
        assert.match(add.textContent ?? '', /Add a client/);
    } finally {
        act(() => root.unmount());
        container.remove();
    }
});
