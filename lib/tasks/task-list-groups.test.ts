import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { OrganizationContext } from '../../components/providers/organization-provider.tsx';
import { TimerContext } from '../../components/providers/timer-provider.tsx';
import { TaskListView } from '../../components/tasks/TaskListView.tsx';
import type { Task } from '../types.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.document = dom.window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const timer = {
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

function task(clientName: string): Task {
    return {
        id: clientName,
        organizationId: 'org-1',
        clientName,
        title: `Task for ${clientName}`,
        status: 'todo',
        priority: 'medium',
        assignees: [],
        tags: [],
        subtasks: [],
    };
}

const tasks = [task('Northwind'), task('Acme')];

function setup(t: TestContext) {
    const container = document.createElement('div');
    const root = createRoot(container);
    t.after(async () => { await act(async () => { root.unmount(); }); });

    return {
        async render(tasks: Task[]) {
            await act(async () => {
                root.render(createElement(OrganizationContext.Provider, {
                    value: { organization: null, memberships: [], isLoading: false, setOrganization: () => {} },
                }, createElement(TimerContext.Provider, { value: timer },
                    createElement(TaskListView, { tasks, onTaskClick: () => {} }),
                )));
            });
        },
        rows() {
            return Array.from(container.querySelectorAll('tbody td:first-child span.font-medium'))
                .filter(title => title.textContent?.startsWith('Task for '))
                .map(title => title.textContent);
        },
        async click(label: string) {
            const button = Array.from(container.querySelectorAll('button'))
                .find(button => button.textContent === label);
            assert.ok(button, label);
            await act(async () => { button.click(); });
        },
        async toggle(clientName: string) {
            const row = Array.from(container.querySelectorAll<HTMLTableRowElement>('tbody tr'))
                .find(row => row.textContent?.startsWith(clientName));
            assert.ok(row, clientName);
            await act(async () => { row.click(); });
        },
    };
}

test('only the first client group in table order starts expanded', async t => {
    const list = setup(t);
    await list.render(tasks);
    assert.deepEqual(list.rows(), ['Task for Northwind']);
});

test('a single client group starts expanded', async t => {
    const list = setup(t);
    await list.render([tasks[1]]);
    assert.deepEqual(list.rows(), ['Task for Acme']);
});

test('Expand all and Collapse all keep their selections on refresh', async t => {
    const list = setup(t);
    await list.render(tasks);
    await list.click('Expand all');
    assert.deepEqual(list.rows(), ['Task for Northwind', 'Task for Acme']);
    await list.render(tasks.map(task => ({ ...task })));
    assert.deepEqual(list.rows(), ['Task for Northwind', 'Task for Acme']);

    await list.click('Collapse all');
    assert.deepEqual(list.rows(), []);
    await list.render(tasks.map(task => ({ ...task })));
    assert.deepEqual(list.rows(), []);
});

test('late-loaded tasks get the default and a group toggle survives refresh', async t => {
    const list = setup(t);
    await list.render([]);
    await list.render(tasks);
    assert.deepEqual(list.rows(), ['Task for Northwind']);

    await list.toggle('Northwind');
    await list.toggle('Acme');
    await list.render(tasks.map(task => ({ ...task })));
    assert.deepEqual(list.rows(), ['Task for Acme']);
});
