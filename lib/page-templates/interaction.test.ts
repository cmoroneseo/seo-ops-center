import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React, { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { pageTemplateById } from './templates.ts';

test('the city wireframe switches view and copies a research-backed writer brief', async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://example.test/page-templates?template=city-page' });
    const writes: string[] = [];
    const previous = Object.fromEntries(['React', 'window', 'self', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(key =>
        [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    const globals = { React, window: dom.window, self: dom.window, document: dom.window.document, navigator: {
        userAgent: 'test', clipboard: { writeText: async (value: string) => { writes.push(value); } },
    }, IS_REACT_ACT_ENVIRONMENT: true };
    for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    const require = createRequire(import.meta.url);
    const { createRoot } = require('react-dom/client') as typeof import('react-dom/client');
    const { default: Library } = require('../../app/(dashboard)/page-templates/PageTemplateLibrary.tsx') as typeof import('../../app/(dashboard)/page-templates/PageTemplateLibrary');
    const root = createRoot(dom.window.document.getElementById('root')!);
    const button = (name: string) => {
        const result = [...dom.window.document.querySelectorAll('button')].find(el => el.textContent?.trim() === name);
        assert(result, 'Missing button: ' + name);
        return result;
    };
    try {
        await act(async () => root.render(createElement(Library, { template: pageTemplateById('city-page') })));
        assert.match(dom.window.document.querySelector('h1')?.textContent ?? '', /Page Template Library/);
        assert.equal(dom.window.document.querySelector('a[aria-current="page"]')?.getAttribute('href'), '/page-templates?template=city-page');
        assert.equal(button('Desktop').getAttribute('aria-pressed'), 'true');
        const example = () => dom.window.document.querySelector<HTMLImageElement>('figure img');
        const fullSize = () => [...dom.window.document.querySelectorAll('a')].find(link => link.textContent?.includes('Open full-size preview'));
        assert.equal(example()?.getAttribute('src'), '/page-template-examples/city-page-desktop.webp');
        assert.match(example()?.alt ?? '', /Plumbing in Temecula/);
        assert.equal(fullSize()?.getAttribute('href'), example()?.getAttribute('src'));
        assert.match(dom.window.document.querySelector('summary')?.textContent ?? '', /Page structure and writing guidance/);
        await act(async () => button('Mobile').click());
        assert.equal(button('Desktop').getAttribute('aria-pressed'), 'false');
        assert.equal(button('Mobile').getAttribute('aria-pressed'), 'true');
        assert.equal(example()?.getAttribute('src'), '/page-template-examples/city-page-mobile.webp');
        assert.equal(fullSize()?.getAttribute('href'), example()?.getAttribute('src'));
        await act(async () => root.render(createElement(Library, { template: pageTemplateById('service-in-city') })));
        assert.equal(example()?.getAttribute('src'), '/page-template-examples/service-in-city-mobile.webp');
        await act(async () => root.render(createElement(Library, { template: pageTemplateById('city-page') })));
        await act(async () => button('Copy brief').click());
        assert.equal(writes.length, 1);
        assert.match(writes[0], /City service-area hub brief/);
        assert.ok(writes[0].split(/\s+/).some(token => {
            try {
                const url = new URL(token);
                return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname === 'staigerplumbing.org';
            } catch {
                return false;
            }
        }));
        assert.match(dom.window.document.querySelector('[role="status"]')?.textContent ?? '', /Brief copied/);
    } finally {
        await act(async () => root.unmount());
        for (const [key, descriptor] of Object.entries(previous)) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
        dom.window.close();
    }
});
