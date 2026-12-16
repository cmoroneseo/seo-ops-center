import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';

import type { StageListTask } from './stage-list.ts';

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
const { AppRouterContext } = require('next/dist/shared/lib/app-router-context.shared-runtime') as {
    AppRouterContext: React.Context<{ push: () => void; refresh: () => void } | null>;
};
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client');
const { WorkPlanBasecamp } = require('@/components/seo-plan/WorkPlanBasecamp') as typeof import('@/components/seo-plan/WorkPlanBasecamp');
const { TaskToolbar } = require('@/components/seo-plan/TaskToolbar') as typeof import('@/components/seo-plan/TaskToolbar');
const { BasecampImportModal } = require('@/components/workspace/BasecampImportModal') as typeof import('@/components/workspace/BasecampImportModal');

const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const press = (target: Element, key: string) => act(async () => {
    target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
});

function task(): StageListTask {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        title: 'Draft the page title',
        status: 'todo',
        position: 1,
        parentTaskId: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        category: null,
        basecamp: false,
        recurring: false,
    };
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

function shell(child: React.ReactElement) {
    return createElement('div', { className: 'ops-preview ops-cobalt', style: { '--font-ops': 'Fixture Sans' } }, child);
}

function importer(reload = () => undefined) {
    return createElement(WorkPlanBasecamp, {
        clientId: '22222222-2222-4222-8222-222222222222',
        organizationId: '33333333-3333-4333-8333-333333333333',
        tasks: [task()],
        reload,
        connectedProjectId: '1001',
    });
}

function setValue(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

test('the import dialog carries the redesigned scope, describes itself, and returns focus', async (t) => {
    const warnings: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
        warnings.push(args.map(item => String(item)).join(' '));
        original(...args);
    };
    t.after(() => { console.error = original; });

    const container = await mount(t, shell(importer()));
    const opener = [...container.querySelectorAll('button')].find(button => button.textContent === 'Import from Basecamp')!;
    opener.focus();
    await act(async () => { opener.click(); });
    await tick();

    const content = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
    const scope = content.closest('[data-ops-dialog-scope]');
    assert.ok(scope);
    assert.match(scope!.className, /\bops-preview\b/);
    assert.match(scope!.className, /\bops-cobalt\b/);
    assert.equal(content.classList.contains('staff-canvas'), false);
    assert.equal(content.getAttribute('data-work-plan-basecamp'), '');
    const describedBy = content.getAttribute('aria-describedby');
    assert.ok(describedBy);
    assert.match(document.getElementById(describedBy!)?.textContent ?? '', /Paste a Basecamp URL/);
    assert.equal(warnings.some(line => /Missing `Description`/.test(line)), false);

    await press(document.activeElement!, 'Escape');
    await tick();
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(document.activeElement?.textContent, 'Import from Basecamp');
    assert.equal((document.activeElement as HTMLElement).isConnected, true);
});

test('paste and link dialogs stay in the preview scope for empty, invalid, and ready states', async (t) => {
    const container = await mount(t, shell(importer()));
    const open = async (label: string) => {
        const opener = [...container.querySelectorAll('button')].find(button => button.textContent === 'Import from Basecamp')!;
        await act(async () => { opener.click(); });
        await tick();
        const choice = [...document.querySelectorAll('button')].find(button => button.textContent === label)!;
        await act(async () => { choice.click(); });
        await tick();
    };

    await open('Paste Basecamp URL');
    let content = document.querySelector<HTMLElement>('[data-work-plan-basecamp]')!;
    assert.ok(content.closest('[data-ops-dialog-scope].ops-preview.ops-cobalt'));
    let action = [...content.querySelectorAll('button')].find(button => button.textContent === 'Import task')!;
    assert.equal(action.disabled, true);

    const url = content.querySelector<HTMLInputElement>('input[type="url"]')!;
    await act(async () => { setValue(url, 'https://example.com/not-a-todo'); });
    assert.match(content.textContent ?? '', /Paste a to-do link/);
    assert.equal(action.disabled, true);

    await act(async () => { setValue(url, 'https://app.basecamp.com/1/buckets/1001/todos/2002'); });
    assert.match(content.textContent ?? '', /Basecamp to-do #2002/);
    assert.equal(action.disabled, false);

    await press(content, 'Escape');
    await tick();
    await open('Link existing task');
    content = document.querySelector<HTMLElement>('[data-work-plan-basecamp]')!;
    assert.ok(content.closest('[data-ops-dialog-scope]'));
    const select = content.querySelector('select')!;
    assert.match(select.textContent ?? '', /Draft the page title/);
    action = [...content.querySelectorAll('button')].find(button => button.textContent === 'Link task')!;
    assert.equal(action.disabled, true);
    await act(async () => {
        select.value = '11111111-1111-4111-8111-111111111111';
        select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(action.disabled, true);
});

test('the browse importer stays inside the preview instead of the staff canvas', async (t) => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/projects')) return Response.json({ projects: [{ id: 1001, name: 'Sample project' }] });
        if (url.includes('/imported-ids')) return Response.json({ ids: [] });
        if (url.includes('/todolists')) return Response.json({ todolists: [{ id: 9, title: 'Sample list', name: 'Sample list', todos_count: 1 }] });
        return Response.json({ todos: [] });
    }) as typeof fetch;
    t.after(() => { globalThis.fetch = original; });

    const container = await mount(t, shell(createElement(AppRouterContext.Provider, {
        value: { push() {}, refresh() {} },
    }, createElement(BasecampImportModal, {
        isOpen: true,
        clientId: '22222222-2222-4222-8222-222222222222',
        organizationId: '33333333-3333-4333-8333-333333333333',
        preselectedProjectId: '1001',
        onClose: () => undefined,
        onSuccess: () => undefined,
    }))));
    await tick();
    const panel = document.querySelector<HTMLElement>('[data-basecamp-import]');
    assert.ok(panel);
    assert.ok(container.querySelector('.ops-preview')!.contains(panel!));
    assert.equal(panel!.closest('.staff-canvas'), null);
    assert.equal(panel!.closest('[role="dialog"]')?.getAttribute('aria-label'), 'Import from Basecamp');
});

test('Escape in the browse importer puts focus back on the Import from Basecamp button', async (t) => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/projects')) return Response.json({ projects: [{ id: 1001, name: 'Sample project' }] });
        if (url.includes('/imported-ids')) return Response.json({ ids: [] });
        if (url.includes('/todolists')) return Response.json({ todolists: [] });
        return Response.json({ todos: [] });
    }) as typeof fetch;
    t.after(() => { globalThis.fetch = original; });

    const container = await mount(t, createElement(AppRouterContext.Provider, {
        value: { push() {}, refresh() {} },
    }, shell(importer())));
    const opener = [...container.querySelectorAll('button')].find(button => button.textContent === 'Import from Basecamp')!;
    opener.focus();
    await act(async () => { opener.click(); });
    await tick();
    const browse = [...document.querySelectorAll('button')].find(button => button.textContent === 'Browse Basecamp')!;
    await act(async () => { browse.click(); });
    await tick();
    assert.ok(document.querySelector('[data-basecamp-import]'));

    await press(document.activeElement!, 'Escape');
    await tick();
    assert.equal(document.querySelector('[data-basecamp-import]') === null, true, 'the importer closes');
    assert.equal(document.activeElement === opener, true, 'focus is back on ' + document.activeElement?.tagName + ' ' + document.activeElement?.textContent);
});

function ToolbarPage() {
    const [open, setOpen] = React.useState(false);
    const returnFocus = React.useRef<HTMLElement | null>(null);
    return createElement('div', null,
        createElement(TaskToolbar, {
            clientName: 'Sample client', activeCount: 0, completedCount: 0, overflowImport: true, onCreate: () => undefined,
            onImport: (target: HTMLElement | null) => { returnFocus.current = target; setOpen(true); },
        }),
        open && createElement(BasecampImportModal, {
            isOpen: true, clientId: '22222222-2222-4222-8222-222222222222', organizationId: '33333333-3333-4333-8333-333333333333',
            returnFocusTo: returnFocus, onClose: () => setOpen(false), onSuccess: () => undefined,
        }),
    );
}

test('Escape in the importer opened from the task actions menu puts focus back on that menu button', async (t) => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (String(input).includes('/projects')) return Response.json({ projects: [] });
        return Response.json({ ids: [] });
    }) as typeof fetch;
    t.after(() => { globalThis.fetch = original; });

    const container = await mount(t, createElement(AppRouterContext.Provider, { value: { push() {}, refresh() {} } }, shell(createElement(ToolbarPage))));
    const menuButton = container.querySelector<HTMLButtonElement>('[aria-label="Task actions"]')!;
    menuButton.focus();
    await act(async () => { menuButton.click(); });
    const item = container.querySelector<HTMLElement>('[role="menuitem"]')!;
    item.focus();
    await act(async () => { item.click(); });
    await tick();
    assert.ok(document.querySelector('[data-basecamp-import]'));

    await press(document.activeElement!, 'Escape');
    await tick();
    assert.equal(document.querySelector('[data-basecamp-import]') === null, true, 'the importer closes');
    assert.equal(document.activeElement === menuButton, true, 'focus is back on ' + document.activeElement?.tagName);
});

test('the browse importer never prints "undefined tasks" for a list whose count is unknown', async (t) => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/projects')) return Response.json({ projects: [{ id: 1001, name: 'Sample project' }] });
        if (url.includes('/imported-ids')) return Response.json({ ids: [] });
        if (url.includes('/todolists')) return Response.json({ todolists: [{ id: 9, title: 'Sample list', name: 'Sample list' }] });
        return Response.json({ todos: [] });
    }) as typeof fetch;
    t.after(() => { globalThis.fetch = original; });

    await mount(t, createElement(AppRouterContext.Provider, { value: { push() {}, refresh() {} } }, shell(createElement(BasecampImportModal, {
        isOpen: true, clientId: '22222222-2222-4222-8222-222222222222', organizationId: '33333333-3333-4333-8333-333333333333',
        preselectedProjectId: '1001', onClose: () => undefined, onSuccess: () => undefined,
    }))));
    await tick();
    const text = document.querySelector('[data-basecamp-import]')?.textContent ?? '';
    assert.match(text, /Sample list/);
    assert.doesNotMatch(text, /undefined|NaN/);
});
