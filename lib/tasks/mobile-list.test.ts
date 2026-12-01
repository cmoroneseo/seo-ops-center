import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { MyTasksQueue } from '../../components/tasks/MyTasksQueue.tsx';
import { TaskMobileList } from '../../components/tasks/TaskMobileList.tsx';
import type { Task } from '../types.ts';
import { groupMyTasks } from './my-tasks.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: 'task-1',
        organizationId: 'org-1',
        title: 'Write the meta description',
        clientName: 'Northwind',
        assignees: [],
        dueDate: '2026-03-04',
        priority: 'medium',
        status: 'in_progress',
        tags: [],
        subtasks: [],
        ...overrides,
    };
}

test('a phone task card shows status and due date without a wide table', () => {
    const html = renderToStaticMarkup(createElement(TaskMobileList, {
        tasks: [
            task(),
            task({ id: 'task-2', title: 'Fix the title tag', status: 'todo', dueDate: '2026-03-01' }),
            task({ id: 'task-3', title: 'Publish the page', status: 'done', dueDate: null }),
        ],
        onTaskClick: () => undefined,
        showClient: true,
        today: '2026-03-03',
    }));

    assert.match(html, /Write the meta description/);
    assert.match(html, /Northwind/);
    assert.match(html, /Status[\s\S]*In progress/);
    assert.match(html, /Due[\s\S]*Mar 4, 2026/);
    assert.match(html, /Fix the title tag/);
    assert.match(html, /To do/);
    assert.match(html, /Mar 1, 2026/);
    assert.match(html, /Overdue/);
    assert.match(html, /Publish the page/);
    assert.match(html, /No date/);
    assert.equal(html.includes('min-w-['), false);
    assert.match(html, /sm:hidden/);
});

test('an empty My Tasks queue does not render a wide table', () => {
    const html = renderToStaticMarkup(createElement(MyTasksQueue, {
        groups: groupMyTasks([], '2026-03-03'),
        onTaskClick: () => undefined,
    }));
    assert.match(html, /No tasks are assigned to you/);
    assert.equal(html.includes('min-w-['), false);
    assert.equal(html.includes('<table'), false);
});

test('a long unbroken title wraps inside the phone card and stays in the markup', () => {
    const title = `QA r2 ${'L'.repeat(294)}`;
    const html = renderToStaticMarkup(createElement(TaskMobileList, {
        tasks: [task({ title })],
        onTaskClick: () => undefined,
        today: '2026-03-03',
    }));

    assert.match(html, new RegExp(`<span class="(?=[^"]*min-w-0)(?=[^"]*max-w-full)(?=[^"]*(?:break-words|break-all))[^"]*">${title}</span>`));
});

test('the desktop table constrains the task column and truncates long titles', () => {
    const view = readFileSync(new URL('../../components/tasks/TaskListView.tsx', import.meta.url), 'utf8');

    assert.match(view, /<table className="[^"]*w-full[^"]*table-fixed/);
    assert.match(view, /<th className="[^"]*min-w-0[^"]*">Task<\/th>/);
    assert.doesNotMatch(view, /<th className="[^"]*min-w-\[[^"]*">Task<\/th>/);
    assert.match(view, /<td className="[^"]*min-w-0[^"]*">[\s\S]*?<div className="[^"]*min-w-0[^"]*flex-col[^"]*">\s*<span title=\{task\.title\} className=\{cn\(\s*"[^"]*min-w-0[^"]*truncate[^"]*"[\s\S]*?>\s*\{task\.title\}\s*<\/span>/);
});

test('My Tasks keeps status and due on the phone card and hides the wide table until sm', () => {
    const html = renderToStaticMarkup(createElement(MyTasksQueue, {
        groups: groupMyTasks([task()], '2026-03-03'),
        onTaskClick: () => undefined,
    }));
    assert.match(html, /sm:hidden/);
    assert.match(html, /Status[\s\S]*In progress/);
    assert.match(html, /Due[\s\S]*Mar 4, 2026/);
    assert.match(html, /hidden overflow-x-auto[\s\S]*sm:block/);
    assert.match(html, /min-w-\[560px\]/);
});

test('the tasks toolbar keeps New Task on one line and the page does not scroll sideways', () => {
    const page = readFileSync(new URL('../../app/(dashboard)/tasks/page.tsx', import.meta.url), 'utf8');
    assert.match(page, /overflow-x-hidden/);
    assert.match(page, /whitespace-nowrap[^"]*"[\s\S]{0,120}New Task/);
    assert.match(page, /flex-wrap items-center/);
});

test('New Task offers active and onboarding clients', () => {
    const page = readFileSync(new URL('../../app/(dashboard)/tasks/page.tsx', import.meta.url), 'utf8');
    assert.match(page, /useClients\(\{\s*statuses:\s*\['Active',\s*'Onboarding'\]\s*\}\)/);
    assert.doesNotMatch(page, /statuses:\s*\['Active'\]/);
});
