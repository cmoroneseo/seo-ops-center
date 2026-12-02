import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { ClientProject } from '@/lib/types';

import { createRequire } from 'node:module';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.self = globalThis.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Element = dom.window.Element;
globalThis.Node = dom.window.Node;
globalThis.HTMLInputElement = dom.window.HTMLInputElement;
globalThis.HTMLSelectElement = dom.window.HTMLSelectElement;
globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
const elementPrototype = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
elementPrototype.attachEvent ??= () => undefined;
elementPrototype.detachEvent ??= () => undefined;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.Event = dom.window.Event;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Radix reads `document` when it is first loaded, so load it after the globals above.
const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client');
const { ReassignModal } = require('@/components/workspace/ReassignModal') as typeof import('@/components/workspace/ReassignModal');
const { ClientActionsMenu } = require('@/components/workspace/ClientActionsMenu') as typeof import('@/components/workspace/ClientActionsMenu');
const { OrganizationContext } = require('@/components/providers/organization-provider') as typeof import('@/components/providers/organization-provider');

async function mount(t: test.TestContext, element: React.ReactElement) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        container.remove();
    });
    await act(async () => { root.render(element); });
    return container;
}


async function closeAndCheckFocus(panel: Element, opener: Element) {
    const cancel = [...panel.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Cancel');
    assert.ok(cancel);
    await act(async () => cancel.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(document.querySelector('[aria-modal="true"]'), null);
    assert.ok(document.activeElement === opener, 'focus returns to the opener');
}

test('Reassign client takes focus and returns it on cancel', async (t) => {
    function Page() {
        const [open, setOpen] = useState(false);
        return createElement(React.Fragment, null,
            createElement('button', { id: 'reassign', onClick: () => setOpen(true) }, 'Reassign'),
            open && createElement(ReassignModal, {
                client: { id: 'client-1', clientName: 'Maya' } as ClientProject,
                currentManager: 'Ada',
                onClose: () => setOpen(false),
                onSuccess: () => undefined,
            }),
        );
    }
    const container = await mount(t, createElement(OrganizationContext.Provider, {
        value: { organization: null, memberships: [], isLoading: false, setOrganization: () => undefined },
    }, createElement(Page)));
    const opener = container.querySelector<HTMLButtonElement>('#reassign')!;
    opener.focus();
    await act(async () => opener.click());

    const panel = container.querySelector('[role="dialog"][aria-label="Reassign client"]');
    assert.ok(panel);
    assert.ok(panel.contains(document.activeElement));
    await closeAndCheckFocus(panel, opener);
});

test('Delete client focuses Cancel and returns focus to Client actions after the menu closes', async (t) => {
    const container = await mount(t, createElement(ClientActionsMenu, {
        clientId: 'client-1',
        clientName: 'Maya',
        canDelete: true,
        onDeleted: () => undefined,
    }));
    const opener = container.querySelector<HTMLButtonElement>('button[aria-label="Client actions"]')!;
    opener.focus();
    await act(async () => opener.click());
    const item = container.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    item.focus();
    await act(async () => item.click());

    const panel = container.querySelector('[role="dialog"]');
    assert.ok(panel);
    assert.ok(panel.contains(document.activeElement));
    assert.equal(document.activeElement?.textContent?.trim(), 'Cancel');
    await closeAndCheckFocus(panel, opener);
});
