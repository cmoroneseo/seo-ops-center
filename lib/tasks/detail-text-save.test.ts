import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React, { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { OrganizationContext } from '../../components/providers/organization-provider.tsx';
import { TimerContext } from '../../components/providers/timer-provider.tsx';
import type { Organization, Task } from '../types.ts';
import type { updateTask } from '../supabase/tasks.ts';

delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Element = dom.window.Element;
globalThis.Node = dom.window.Node;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.HTMLInputElement = dom.window.HTMLInputElement;
globalThis.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
globalThis.HTMLSelectElement = dom.window.HTMLSelectElement;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const elementPrototype = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
elementPrototype.attachEvent ??= () => undefined;
elementPrototype.detachEvent ??= () => undefined;

const require = createRequire(import.meta.url);
const { TaskDetailModal } = require('../../components/tasks/TaskDetailModal.tsx') as typeof import('../../components/tasks/TaskDetailModal.tsx');

const organization: Organization = {
    id: 'org-1',
    name: 'Demo Agency',
    slug: 'demo',
    subscriptionStatus: 'active',
    planType: 'starter',
    createdAt: '2026-10-01T00:00:00.000Z',
};

const timerValue = {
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
};

function openTask(): Task {
    return {
        id: 'task-1',
        organizationId: 'org-1',
        title: 'Write the brief',
        description: 'First draft',
        assignees: [],
        priority: 'medium',
        status: 'todo',
        tags: [],
        subtasks: [],
    };
}

function setControlValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const prototype = element instanceof dom.window.HTMLTextAreaElement
        ? dom.window.HTMLTextAreaElement.prototype
        : dom.window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    element.focus();
    element.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true }));
    setter?.call(element, value);
    const tracked = element as HTMLInputElement & { _valueTracker?: { setValue: (value: string) => void } };
    tracked._valueTracker?.setValue(value === '' ? 'x' : '');
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    element.dispatchEvent(new dom.window.KeyboardEvent('keyup', { bubbles: true }));
}

function leaveField(element: HTMLElement) {
    element.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }));
    element.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
}

async function mount(options: {
    saveTask: typeof updateTask;
    onUpdate?: (task: Task) => void;
    onClose?: () => void;
}) {
    const readers = {
        async getTask() {
            return { task: openTask(), subtasks: [], loggedHours: 0 };
        },
        async getTaskComments() {
            return [];
        },
        async getTaskTimeLogs() {
            return [];
        },
    };

    function Host() {
        const [current, setCurrent] = useState(openTask);
        return createElement(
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
                { value: timerValue },
                createElement(TaskDetailModal, {
                    task: current,
                    isOpen: true,
                    onClose: () => options.onClose?.(),
                    onUpdate: updated => {
                        options.onUpdate?.(updated);
                        setCurrent(updated);
                    },
                    taskReaders: readers,
                    saveTask: options.saveTask,
                }),
            ),
        );
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    await act(async () => {
        root.render(createElement(Host));
    });
    await act(async () => {
        await Promise.resolve();
    });
    return {
        container,
        async close() {
            await act(async () => { root.unmount(); });
            container.remove();
        },
    };
}

test('editing the title saves on blur, Enter, and close, and the list hears the new title', async () => {
    const patches: { title?: string }[] = [];
    const shown: string[] = [];
    let plannerRefreshes = 0;
    const onPlanner = () => { plannerRefreshes += 1; };
    window.addEventListener('planner:data-changed', onPlanner);
    const { container, close } = await mount({
        async saveTask(_id, patch) {
            patches.push(patch);
            return { success: true, data: { ...openTask(), ...patch, title: patch.title ?? openTask().title } };
        },
        onUpdate: task => { if (task.title) shown.push(task.title); },
    });
    try {
        const title = container.querySelector('input[placeholder="Task title…"]');
        assert.ok(title instanceof dom.window.HTMLInputElement);

        await act(async () => { setControlValue(title, 'Write the brief'); leaveField(title); });
        assert.equal(patches.length, 0);

        await act(async () => { setControlValue(title, 'Rewrite the brief'); leaveField(title); });
        assert.equal(patches.at(-1)?.title, 'Rewrite the brief');
        assert.equal(shown.at(-1), 'Rewrite the brief');
        assert.equal(plannerRefreshes, 1);

        await act(async () => {
            setControlValue(title, 'Brief v3');
            title.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        assert.equal(patches.at(-1)?.title, 'Brief v3');

        await act(async () => { setControlValue(title, 'Brief v4'); });
        const closeButton = container.querySelector('button[aria-label="Close task details"]');
        assert.ok(closeButton instanceof dom.window.HTMLButtonElement);
        await act(async () => { closeButton.click(); });
        assert.equal(patches.at(-1)?.title, 'Brief v4');
    } finally {
        window.removeEventListener('planner:data-changed', onPlanner);
        await close();
    }
});

test('a failed title save shows an error and does not tell the list the new title stuck', async () => {
    const shown: string[] = [];
    const { container, close } = await mount({
        async saveTask() {
            return { success: false, error: 'not saved' };
        },
        onUpdate: task => shown.push(task.title),
    });
    try {
        const title = container.querySelector('input[placeholder="Task title…"]');
        assert.ok(title instanceof dom.window.HTMLInputElement);
        await act(async () => { setControlValue(title, 'Lost edit'); leaveField(title); });
        assert.match(container.textContent ?? '', /Could not save changes/);
        assert.equal(shown.at(-1), 'Write the brief');
    } finally {
        await close();
    }
});

test('editing the description saves on blur and shows an error when the save fails', async () => {
    const patches: { description?: string }[] = [];
    const { container, close } = await mount({
        async saveTask(_id, patch) {
            patches.push(patch);
            if (patch.description === 'Broken notes') return { success: false, error: 'not saved' };
            return { success: true, data: { ...openTask(), description: patch.description } };
        },
    });
    try {
        const notes = container.querySelector('textarea');
        assert.ok(notes instanceof dom.window.HTMLTextAreaElement);
        await act(async () => { setControlValue(notes, 'Second draft'); leaveField(notes); });
        assert.equal(patches.at(-1)?.description, 'Second draft');

        await act(async () => { setControlValue(notes, 'Broken notes'); leaveField(notes); });
        assert.match(container.textContent ?? '', /Failed to save/);
    } finally {
        await close();
    }
});
