import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React, { act, createElement } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { EventDetailPanel } from '../../components/planner/EventDetailPanel.tsx';
import { taskToDetailItem } from '../planner/items.ts';
import { OrganizationContext } from '../../components/providers/organization-provider.tsx';
import { TimerContext } from '../../components/providers/timer-provider.tsx';
import type { ClientProject, Organization, Task, TaskInsert } from '../types.ts';

// CI provides public Supabase credentials. These forms look up the signed-in
// user and the client's Basecamp flags, and a live client keeps the process open.
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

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
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const elementPrototype = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
elementPrototype.attachEvent ??= () => undefined;
elementPrototype.detachEvent ??= () => undefined;

globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client');
const { CreateTaskModal } = require('../../components/tasks/CreateTaskModal.tsx') as typeof import('../../components/tasks/CreateTaskModal.tsx');
const { TimeLogModal } = require('../../components/workspace/TimeLogModal.tsx') as typeof import('../../components/workspace/TimeLogModal.tsx');
const { TaskDetailModal } = require('../../components/tasks/TaskDetailModal.tsx') as typeof import('../../components/tasks/TaskDetailModal.tsx');

function setValue(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
    const prototype = element instanceof dom.window.HTMLTextAreaElement
        ? dom.window.HTMLTextAreaElement.prototype
        : element instanceof dom.window.HTMLSelectElement
            ? dom.window.HTMLSelectElement.prototype
            : dom.window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    element.focus();
    setter?.call(element, value);
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    element.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    element.dispatchEvent(new dom.window.KeyboardEvent('keyup', { bubbles: true }));
}

function switchNamed(container: ParentNode, label: string): HTMLInputElement {
    const found = [...container.querySelectorAll('label')].find(item => item.textContent?.includes(label));
    const input = found?.querySelector('input');
    assert.ok(input instanceof HTMLInputElement, label);
    return input;
}

const organization: Organization = {
    id: 'org-1',
    name: 'Demo Agency',
    slug: 'demo',
    subscriptionStatus: 'active',
    planType: 'starter',
    createdAt: '2026-10-01T00:00:00.000Z',
};

function task(): Task {
    return {
        id: 'task-1',
        organizationId: 'org-1',
        clientId: 'client-1',
        clientName: 'Maya',
        title: 'Submit sitemap',
        assignees: [],
        priority: 'medium',
        status: 'todo',
        tags: [],
        subtasks: [],
    };
}

test('Escape only calls onClose while the new task dialog is open', async (t) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        container.remove();
    });

    const onClose = t.mock.fn();
    const renderModal = (isOpen: boolean) => act(async () => {
        root.render(createElement(CreateTaskModal, {
            isOpen,
            onClose,
            onCreated: () => undefined,
            organizationId: 'org-1',
        }));
    });
    const pressEscape = () => act(() => {
        window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    await renderModal(true);
    pressEscape();
    assert.equal(onClose.mock.callCount(), 1);

    await renderModal(false);
    pressEscape();
    assert.equal(onClose.mock.callCount(), 1);
});

test('the open new task dialog exposes accessible control names', async (t) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        container.remove();
    });

    await act(async () => {
        root.render(createElement(CreateTaskModal, {
            isOpen: true,
            onClose: () => undefined,
            onCreated: () => undefined,
            organizationId: 'org-1',
        }));
    });

    const controlsByRole = {
        textbox: 'input[type="text"], textarea',
        combobox: 'select:not([multiple])',
        date: 'input[type="date"]',
        button: 'button',
    };
    function findNamedControl(role: keyof typeof controlsByRole, name: string) {
        return [...container.querySelectorAll(controlsByRole[role])].find(element => {
            const label = element.id ? container.querySelector(`label[for="${element.id}"]`) : null;
            return (element.getAttribute('aria-label') ?? label?.textContent ?? element.textContent)?.trim() === name;
        });
    }

    assert.ok(findNamedControl('textbox', 'Task title'), 'Task title textbox');
    assert.ok(findNamedControl('textbox', 'Description'), 'Description textbox');
    assert.ok(findNamedControl('combobox', 'Priority'), 'Priority combobox');
    assert.ok(findNamedControl('combobox', 'Category'), 'Category combobox');
    assert.ok(findNamedControl('date', 'Due Date'), 'Due Date input');
    assert.ok(findNamedControl('textbox', 'New subtask'), 'New subtask textbox');
    const close = findNamedControl('button', 'Close');
    assert.ok(close, 'Close button');
    assert.equal(close.getAttribute('type'), 'button');
});

test('a new task has no stage field and submits a draft without stage', async () => {
    const created: TaskInsert[] = [];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    await act(async () => {
        root.render(createElement(CreateTaskModal, {
            isOpen: true,
            onClose: () => undefined,
            onCreated: () => undefined,
            organizationId: 'org-1',
            createTask: async (draft) => {
                created.push(draft);
                return { success: false, error: 'stopped' };
            },
        }));
    });

    assert.equal(container.querySelector('#create-task-stage'), null);
    const title = container.querySelector<HTMLInputElement>('input[placeholder="Task title…"]');
    assert.ok(title);
    await act(async () => {
        setValue(title, 'Write the brief');
    });
    await act(async () => {
        container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    });
    assert.equal(created[0]?.title, 'Write the brief');
    assert.ok(created[0]);
    assert.equal(Object.hasOwn(created[0], 'stage'), false);
    assert.equal(created[0].clientId, undefined);

    act(() => root.unmount());
    container.remove();
});

test('a new task submits the default client or a different client selected in the form', async () => {
    const clients = [
        { id: 'client-1', clientName: 'Maya' },
        { id: 'client-2', clientName: 'Ada' },
    ];
    const created: TaskInsert[] = [];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
        root.render(createElement(CreateTaskModal, {
            isOpen: true,
            onClose: () => undefined,
            onCreated: () => undefined,
            organizationId: 'org-1',
            defaultTitle: 'Write the brief',
            defaultClientId: 'client-1',
            clients,
            createTask: async draft => {
                created.push(draft);
                return { success: false, error: 'stopped' };
            },
        }));
    });

    const picker = container.querySelector<HTMLSelectElement>('#create-task-client');
    const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]');
    assert.ok(picker && submit);
    assert.equal(picker.labels?.[0]?.textContent, 'Client');
    assert.equal(picker.value, 'client-1');
    await act(async () => submit.click());
    await act(async () => setValue(picker, 'client-2'));
    await act(async () => submit.click());
    await act(async () => setValue(picker, ''));
    await act(async () => submit.click());
    assert.deepEqual(created.map(draft => draft.clientId), ['client-1', 'client-2', undefined]);

    act(() => root.unmount());
    container.remove();
});

test('the planner saves a task client and opens the time form without closing the panel', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const writes: unknown[] = [];
    let changed = false;
    await act(async () => {
        root.render(createElement(EventDetailPanel, {
            item: taskToDetailItem({ ...task(), clientId: undefined, clientName: undefined }),
            clients: [{ id: 'client-1', clientName: 'Maya' }],
            members: [],
            organizationId: 'org-1',
            userId: 'user-1',
            onClose: () => undefined,
            onChanged: () => { changed = true; },
            onDeleted: () => undefined,
            saveTask: async (id, patch) => {
                writes.push([id, patch]);
                return { success: writes.length > 1 };
            },
        }));
    });

    const picker = container.querySelector<HTMLSelectElement>('#task-block-client');
    assert.ok(picker);
    assert.equal(picker.labels?.[0]?.textContent, 'Client');
    assert.equal(container.querySelector('#task-block-duration'), null);
    await act(async () => setValue(picker, 'client-1'));
    assert.match(container.querySelector('[role="alert"]')?.textContent ?? '', /Could not save the client/);
    assert.equal(picker.value, '');
    await act(async () => setValue(picker, 'client-1'));
    assert.deepEqual(writes, Array(2).fill(['task-1', { clientId: 'client-1', updatedBy: 'user-1' }]));
    assert.equal(changed, false);
    assert.equal(container.querySelector('#task-block-client'), null);
    assert.ok(container.querySelector('#task-block-duration'));
    assert.equal(container.querySelector('a[href="/workspace/client-1"]')?.textContent, 'Maya');

    act(() => root.unmount());
    container.remove();
});

test('manual log forms default billable and SEO hours on, and save the toggles', async () => {
    const saved: Array<{ billable?: boolean; countsTowardBudget?: boolean; syncToBasecamp?: boolean }> = [];
    const saveTimeLog = async (
        log: { billable?: boolean; countsTowardBudget?: boolean },
        options?: { syncToBasecamp?: boolean },
    ) => {
        saved.push({
            billable: log.billable,
            countsTowardBudget: log.countsTowardBudget,
            syncToBasecamp: options?.syncToBasecamp,
        });
        return { success: false, error: 'stopped' };
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    const client = { id: 'client-1', clientName: 'Maya', tasks: [] } as ClientProject;
    await act(async () => {
        root.render(createElement(TimeLogModal, {
            isOpen: true,
            onClose: () => undefined,
            clients: [client],
            organizationId: 'org-1',
            initialClientId: 'client-1',
            saveTimeLog,
        }));
    });

    assert.equal(switchNamed(container, 'Billable').checked, true);
    assert.equal(switchNamed(container, 'Counts toward SEO hours').checked, true);
    assert.equal(switchNamed(container, 'Send to Basecamp').disabled, true);

    const hours = container.querySelector<HTMLInputElement>('#time-log-hours');
    const description = container.querySelector<HTMLTextAreaElement>('textarea');
    assert.ok(hours && description);
    await act(async () => {
        switchNamed(container, 'Billable').click();
        switchNamed(container, 'Counts toward SEO hours').click();
        setValue(hours, '1.5');
        setValue(description, 'Outreach');
    });
    await act(async () => {
        container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    });
    assert.deepEqual(saved[0], { billable: false, countsTowardBudget: false, syncToBasecamp: false });
    act(() => root.unmount());
    container.remove();

    const detail = document.createElement('div');
    document.body.appendChild(detail);
    const detailRoot: Root = createRoot(detail);
    const detailSaved: typeof saved = [];
    await act(async () => {
        detailRoot.render(createElement(
            OrganizationContext.Provider,
            {
                value: {
                    organization,
                    memberships: [],
                    isLoading: false,
                    setOrganization: () => undefined,
                },
            },
            createElement(
                TimerContext.Provider,
                {
                    value: {
                        runningTimer: null,
                        pausedTimers: [],
                        getElapsedSeconds: () => 0,
                        startTask: async () => false,
                        pause: async () => undefined,
                        resume: async () => false,
                        switchToTask: async () => false,
                        beginStop: async () => null,
                        finalize: async () => ({ running: null, paused: [] }),
                        discard: async () => undefined,
                        addNote: async () => undefined,
                        editNote: async () => undefined,
                        deleteNote: async () => undefined,
                        getAttemptById: () => null,
                    },
                },
                createElement(TaskDetailModal, {
                    task: task(),
                    isOpen: true,
                    onClose: () => undefined,
                    saveTimeLog: async (log, options) => {
                        detailSaved.push({
                            billable: log.billable,
                            countsTowardBudget: log.countsTowardBudget,
                            syncToBasecamp: options?.syncToBasecamp,
                        });
                        return { success: false, error: 'stopped' };
                    },
                }),
            ),
        ));
    });
    await act(async () => {
        [...detail.querySelectorAll('button')].find(button => button.textContent?.includes('Log time manually'))?.click();
    });
    assert.equal(switchNamed(detail, 'Billable').checked, true);
    assert.equal(switchNamed(detail, 'Counts toward SEO hours').checked, true);
    const taskHours = detail.querySelector<HTMLInputElement>('#task-log-hours');
    assert.ok(taskHours);
    await act(async () => {
        setValue(taskHours, '2');
    });
    await act(async () => {
        [...detail.querySelectorAll('button')].find(button => button.textContent?.includes('Save Entry'))?.click();
    });
    assert.deepEqual(detailSaved[0], { billable: true, countsTowardBudget: true, syncToBasecamp: false });

    act(() => detailRoot.unmount());
    detail.remove();
});

test('the new task footer stays in the card and the phone dialog clears the bottom nav', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
        root.render(createElement(CreateTaskModal, {
            isOpen: true,
            onClose: () => undefined,
            onCreated: () => undefined,
            organizationId: 'org-1',
        }));
    });

    const cancel = [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Cancel');
    assert.ok(cancel);
    const footer = cancel.parentElement;
    assert.ok(footer);
    assert.match(footer.className, /shrink-0/);
    assert.equal(footer.className.includes('overflow-y-auto'), false);
    const scroller = footer.previousElementSibling;
    assert.ok(scroller instanceof HTMLElement);
    assert.match(scroller.className, /overflow-y-auto/);
    assert.equal(footer.parentElement, scroller.parentElement);

    const shell = container.querySelector('.fixed.inset-0.z-\\[140\\]');
    assert.ok(shell instanceof HTMLElement);
    assert.match(shell.className, /pb-\[calc\(4\.5rem\+env\(safe-area-inset-bottom\)\)\]/);
    assert.match(shell.className, /lg:pb-4/);
    const card = shell.firstElementChild;
    assert.ok(card instanceof HTMLElement);
    assert.match(card.className, /max-h-full/);
    assert.match(card.className, /overflow-hidden/);

    act(() => root.unmount());
    container.remove();
});


test('New Task focuses the title, loops Tab, and returns focus after Escape', async (t) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        container.remove();
    });

    const onClose = t.mock.fn();
    function Page() {
        const [open, setOpen] = React.useState(false);
        return createElement(React.Fragment, null,
            createElement('button', { id: 'task-opener', onClick: () => setOpen(true) }, 'Open'),
            createElement(CreateTaskModal, {
                isOpen: open,
                onClose: () => { onClose(); setOpen(false); },
                onCreated: () => undefined,
                organizationId: 'org-1',
                defaultTitle: 'Write the brief',
            }),
        );
    }

    await act(async () => root.render(createElement(Page)));
    const opener = container.querySelector<HTMLButtonElement>('#task-opener')!;
    opener.focus();
    await act(async () => opener.click());

    const title = container.querySelector('input[placeholder="Task title…"]');
    assert.ok(title);
    assert.ok(document.activeElement === title, 'focus is on the title');
    const panel = title.closest('[aria-modal="true"]');
    assert.ok(panel);
    const first = panel.querySelector<HTMLButtonElement>('button')!;
    const last = panel.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const tab = (target: Element, shiftKey = false) => act(() => {
        target.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
            key: 'Tab', bubbles: true, cancelable: true, shiftKey,
        }));
    });

    last.focus();
    tab(last);
    assert.ok(document.activeElement === first, 'focus is on the first');
    tab(first, true);
    assert.ok(document.activeElement === last, 'focus is on the last');

    await act(async () => {
        window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(onClose.mock.callCount(), 1);
    assert.equal(container.querySelector('[aria-modal="true"]'), null);
    assert.ok(document.activeElement === opener, 'focus is on the opener');
});
