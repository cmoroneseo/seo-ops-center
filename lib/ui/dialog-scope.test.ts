import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import React, { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';

import { previewPortalClass, previewScopeElement } from './dialog-scope.ts';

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
globalThis.HTMLButtonElement = dom.window.HTMLButtonElement;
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

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client');
const { Dialog, DialogContent, DialogDescription, DialogTitle } =
    require('@/components/ui/dialog') as typeof import('@/components/ui/dialog');

const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

function channel(value: number): number {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
    const h = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

function mix(base: string, ink: string, amount: number): string {
    const parts = (hex: string) => [0, 2, 4].map(i => parseInt(hex.replace('#', '').slice(i, i + 2), 16));
    const [from, to] = [parts(base), parts(ink)];
    return '#' + from.map((value, i) => Math.round(value * (1 - amount) + to[i] * amount).toString(16).padStart(2, '0')).join('');
}

function block(css: string, selector: string): string {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, selector);
    return css.slice(start, css.indexOf('}', start));
}

function variable(blockText: string, name: string): string {
    const found = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})`).exec(blockText);
    assert.ok(found, name);
    return found[1].length === 4 ? '#' + [...found[1].slice(1)].map(char => char + char).join('') : found[1];
}

test('a classic island inside the preview does not lend its scope to a portaled dialog', () => {
    document.body.innerHTML = '<div class="ops-preview ops-cobalt"><div class="staff-canvas"><button id="open"></button></div></div><button id="classic"></button>';
    const open = document.getElementById('open');
    const classic = document.getElementById('classic');
    assert.equal(previewScopeElement(open), null);
    assert.equal(previewScopeElement(classic), null);
    const shell = document.querySelector('.ops-preview');
    assert.equal(previewScopeElement(shell), shell);
    assert.equal(previewPortalClass(shell!), 'ops-preview ops-cobalt');
    shell!.classList.remove('ops-cobalt');
    assert.equal(previewPortalClass(shell!), 'ops-preview');
});

test('disabled redesign dialog actions clear text and outline contrast', () => {
    const css = readFileSync(new URL('../../app/(dashboard)/experience.css', import.meta.url), 'utf8');
    const light = block(css, '.ops-preview {');
    const dark = block(css, '.dark .ops-preview {');
    const lightMuted = variable(light, '--muted');
    const lightMutedText = variable(light, '--muted-foreground');
    const lightPopover = variable(light, '--popover');
    const darkMuted = variable(dark, '--muted');
    const darkMutedText = variable(dark, '--muted-foreground');
    const darkForeground = variable(dark, '--foreground');
    const darkPopover = variable(dark, '--popover');
    const disabled = css.slice(css.indexOf('Disabled actions use a solid neutral fill'));
    const border = /color-mix\(in srgb, var\(--muted-foreground\) (\d+)%, var\(--popover\)\)/.exec(disabled);
    const lift = /color-mix\(in srgb, var\(--foreground\) (\d+)%, var\(--muted\)\)/.exec(disabled);
    assert.ok(border && lift);
    const borderAmount = Number(border[1]) / 100;
    const liftAmount = Number(lift[1]) / 100;
    const lightOutline = mix(lightPopover, lightMutedText, borderAmount);
    const darkFill = mix(darkMuted, darkForeground, liftAmount);
    const darkOutline = mix(darkPopover, darkMutedText, borderAmount);

    assert.ok(contrast(lightMutedText, lightMuted) >= 4.5, 'light disabled text');
    assert.ok(contrast(lightOutline, lightPopover) >= 3, 'light disabled outline');
    assert.ok(contrast(darkMutedText, darkFill) >= 4.5, 'dark disabled text');
    assert.ok(contrast(darkOutline, darkPopover) >= 3, 'dark disabled outline');
    assert.doesNotMatch(disabled.slice(0, disabled.indexOf('.ops-metrics')), /#(?:db0a8b|ff0080|ec4899|ff5f6d)/i);
    assert.match(disabled, /\.ops-preview \[data-slot="dialog-content"\]/);
    assert.match(disabled, /\.ops-preview \[data-basecamp-import\]/);
    assert.equal(disabled.includes('.staff-canvas'), false);
});

function installTokens() {
    const style = document.createElement('style');
    style.textContent = `
        .ops-preview { --background: #f6f8fc; --primary: #db0a8b; }
        .ops-preview.ops-cobalt { --primary: #104cfa; }
        .dark .ops-preview { --background: #0b0b0c; }
        .dark .ops-preview.ops-cobalt { --primary: #2057ec; }
        .staff-canvas { --background: #f4f4f6; }
    `;
    document.head.appendChild(style);
}

function token(element: Element, name: string): string {
    return getComputedStyle(element).getPropertyValue(name).trim().toLowerCase();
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
    await tick();
    return container;
}

test('a dialog opened in the redesigned preview resolves preview tokens and follows the theme switch', async (t) => {
    installTokens();
    document.documentElement.classList.remove('dark');
    function Page() {
        const [open, setOpen] = useState(true);
        return createElement('div', { className: 'ops-preview ops-cobalt', style: { '--font-ops': 'Fixture Sans' } },
            createElement(Dialog, { open, onOpenChange: setOpen },
                createElement(DialogContent, null,
                    createElement(DialogTitle, null, 'Import from Basecamp'),
                    createElement(DialogDescription, null, 'Paste a to-do URL.'),
                ),
            ),
        );
    }
    await mount(t, createElement(Page));
    const content = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
    const scope = content.closest<HTMLElement>('[data-ops-dialog-scope]');
    assert.ok(scope);
    assert.ok(scope!.contains(content));
    assert.match(scope!.className, /\bops-preview\b/);
    assert.match(scope!.className, /\bops-cobalt\b/);
    // The portaled content does not wear the Classic canvas, so it inherits the
    // scope's tokens. jsdom does not inherit custom properties, so the resolved
    // values are read on the scope element that wraps the dialog.
    assert.equal(content.classList.contains('staff-canvas'), false);
    assert.equal(token(scope!, '--primary'), '#104cfa');
    assert.equal(token(scope!, '--background'), '#f6f8fc');
    assert.equal(token(scope!, '--font-ops').replace(/["']/g, '').toLowerCase(), 'fixture sans');
    assert.equal(content.getAttribute('aria-describedby') ? document.getElementById(content.getAttribute('aria-describedby')!)?.textContent : '', 'Paste a to-do URL.');

    document.documentElement.classList.add('dark');
    assert.equal(token(scope!, '--background'), '#0b0b0c');
    assert.equal(token(scope!, '--primary'), '#2057ec');
    document.documentElement.classList.remove('dark');
});

test('a classic dialog and a classic island keep the staff canvas', async (t) => {
    installTokens();
    document.documentElement.classList.add('dark');
    function Classic() {
        const [open, setOpen] = useState(false);
        return createElement('div', { className: 'staff-canvas' },
            createElement('button', { id: 'classic-open', onClick: () => setOpen(true) }, 'Open'),
            createElement(Dialog, { open, onOpenChange: setOpen },
                createElement(DialogContent, null, createElement(DialogTitle, null, 'Classic')),
            ),
        );
    }
    function Island() {
        const [open, setOpen] = useState(false);
        return createElement('div', { className: 'ops-preview ops-cobalt' },
            createElement('div', { className: 'staff-canvas' },
                createElement('button', { id: 'island-open', onClick: () => setOpen(true) }, 'Open'),
                createElement(Dialog, { open, onOpenChange: setOpen },
                    createElement(DialogContent, null, createElement(DialogTitle, null, 'Island')),
                ),
            ),
        );
    }
    const classic = await mount(t, createElement(Classic));
    await act(async () => { classic.querySelector<HTMLButtonElement>('#classic-open')!.click(); });
    await tick();
    const classicDialog = [...document.querySelectorAll('[data-slot="dialog-content"]')].find(node => node.textContent?.includes('Classic'))!;
    assert.equal(classicDialog.classList.contains('staff-canvas'), true);
    assert.equal(classicDialog.closest('.ops-preview'), null);
    assert.equal(token(classicDialog, '--background'), '#f4f4f6');

    const island = await mount(t, createElement(Island));
    await act(async () => { island.querySelector<HTMLButtonElement>('#island-open')!.click(); });
    await tick();
    const islandDialog = [...document.querySelectorAll('[data-slot="dialog-content"]')].find(node => node.textContent?.includes('Island'))!;
    assert.equal(islandDialog.classList.contains('staff-canvas'), true);
    assert.equal(islandDialog.closest('[data-ops-dialog-scope]'), null);
    assert.equal(token(islandDialog, '--background'), '#f4f4f6');
    document.documentElement.classList.remove('dark');
});
