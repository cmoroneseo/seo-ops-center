import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';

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
const { ModalFocusScope } = require('@/components/ui/modal-focus-scope') as typeof import('@/components/ui/modal-focus-scope');
const { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } =
    require('@/components/ui/dialog') as typeof import('@/components/ui/dialog');

const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
const press = (target: Element, key: string, shiftKey = false) => act(() => {
    target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
});

/** A page with a button that opens a hand-built dialog, like New Task. */
function Page({ onEscape }: { onEscape?: () => void }) {
    const [open, setOpen] = useState(false);
    const close = () => setOpen(false);
    return createElement('div', null,
        createElement('button', { id: 'opener', onClick: () => setOpen(true) }, 'New Task'),
        createElement('button', { id: 'behind' }, 'Behind'),
        open && createElement(ModalFocusScope, { label: 'New task', onEscape: onEscape ? () => { onEscape(); close(); } : close },
            createElement('div', { id: 'panel' },
                createElement('input', { id: 'first', 'aria-label': 'Title' }),
                createElement('button', { id: 'middle' }, 'Save'),
                createElement('button', { id: 'last', onClick: close }, 'Cancel'),
            ),
        ),
    );
}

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

test('a hand-built dialog takes focus on open, keeps Tab inside, and hands focus back on close', async (t) => {
    const container = await mount(t, createElement(Page));
    const opener = container.querySelector<HTMLButtonElement>('#opener')!;
    opener.focus();
    await act(async () => { opener.click(); });
    await tick();

    const panel = document.querySelector<HTMLElement>('#panel')!;
    assert.equal(panel.getAttribute('role'), 'dialog');
    assert.equal(panel.getAttribute('aria-modal'), 'true');
    assert.equal(panel.getAttribute('aria-label'), 'New task');
    assert.equal(document.activeElement?.id, 'first', 'focus moves to the first field');

    const last = panel.querySelector<HTMLElement>('#last')!;
    last.focus();
    press(last, 'Tab');
    assert.equal(document.activeElement?.id, 'first', 'Tab from the last control wraps to the first');

    const first = panel.querySelector<HTMLElement>('#first')!;
    press(first, 'Tab', true);
    assert.equal(document.activeElement?.id, 'last', 'Shift+Tab from the first control wraps to the last');

    container.querySelector<HTMLElement>('#behind')!.focus();
    await tick();
    assert.ok(panel.contains(document.activeElement), 'focus on the page behind is pulled back in');

    await act(async () => { panel.querySelector<HTMLElement>('#last')!.click(); });
    await tick();
    assert.equal(document.activeElement, opener, 'focus returns to the button that opened the dialog');
});

test('Escape closes a hand-built dialog and focus returns to the opener', async (t) => {
    const onEscape = t.mock.fn();
    const container = await mount(t, createElement(Page, { onEscape }));
    const opener = container.querySelector<HTMLButtonElement>('#opener')!;
    opener.focus();
    await act(async () => { opener.click(); });
    await tick();

    press(document.activeElement!, 'Escape');
    await tick();
    assert.equal(onEscape.mock.callCount(), 1);
    assert.equal(document.querySelector('#panel'), null);
    assert.equal(document.activeElement, opener);
});

test('a dialog without onEscape leaves Escape to the dialog itself', async (t) => {
    const container = await mount(t, createElement(ModalFocusScope, { label: 'Notice' },
        createElement('div', { id: 'panel' }, createElement('button', { id: 'only' }, 'OK'))));
    await tick();
    press(container.querySelector('#only')!, 'Escape');
    assert.ok(document.querySelector('#panel'));
});

test('the shared Radix dialog traps focus, closes on Escape, and returns focus to its trigger', async (t) => {
    const container = await mount(t, createElement(Dialog, null,
        createElement(DialogTrigger, { id: 'radix-opener' }, 'Open'),
        createElement(DialogContent, null,
            createElement(DialogTitle, null, 'Rename'),
            createElement(DialogDescription, null, 'Pick a name'),
            createElement('input', { id: 'radix-input', 'aria-label': 'Name' }),
        ),
    ));
    const opener = container.querySelector<HTMLButtonElement>('#radix-opener')!;
    opener.focus();
    await act(async () => { opener.click(); });
    await tick();

    const content = document.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.ok(content.contains(document.activeElement), 'focus moves into the dialog');

    const close = content.querySelector<HTMLElement>('[data-slot="dialog-close"]')!;
    const input = content.querySelector<HTMLElement>('#radix-input')!;
    input.focus();
    press(input, 'Tab');
    assert.ok(content.contains(document.activeElement), 'Tab stays inside');
    close.focus();
    press(close, 'Tab');
    assert.ok(content.contains(document.activeElement), 'Tab from the last control stays inside');

    press(document.activeElement!, 'Escape');
    await tick();
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement, opener);
});
