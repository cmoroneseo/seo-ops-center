import assert from 'node:assert/strict';
import test from 'node:test';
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

function task(status: 'done' | 'todo'): Task {
    return {
        id: status,
        organizationId: 'org-1',
        clientName: 'Northwind',
        title: status === 'done' ? 'Publish the page' : 'Fix the title tag',
        status,
        priority: 'medium',
        assignees: [],
        tags: [],
        subtasks: [],
    };
}

test('desktop task rows show status and open the task when the indicator is clicked', async t => {
    const tasks = [task('done'), task('todo')];
    const clicked: Task[] = [];
    const container = document.createElement('div');
    const root = createRoot(container);
    t.after(async () => { await act(async () => { root.unmount(); }); });

    await act(async () => {
        root.render(createElement(OrganizationContext.Provider, {
            value: { organization: null, memberships: [], isLoading: false, setOrganization: () => {} },
        }, createElement(TimerContext.Provider, { value: timer },
            createElement(TaskListView, { tasks, onTaskClick: task => { clicked.push(task); } }),
        )));
    });

    assert.equal(container.querySelector('tbody input[type="checkbox"]'), null);
    for (const [task, label] of [[tasks[0], 'Done'], [tasks[1], 'Not done']] as const) {
        const row = Array.from(container.querySelectorAll('tbody tr'))
            .find(row => row.textContent?.includes(task.title));
        assert.ok(row, task.title);
        const indicator = row.querySelector<HTMLSpanElement>(`span[role="img"][aria-label="${label}"]`);
        assert.ok(indicator, label);
        assert.equal(indicator.hasAttribute('tabindex'), false);
        await act(async () => { indicator.click(); });
    }
    assert.deepEqual(clicked, tasks);
});
