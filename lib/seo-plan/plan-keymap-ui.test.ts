import test from 'node:test';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
const previous = {
    window: globalThis.window,
    MutationObserver: globalThis.MutationObserver,
    NodeFilter: globalThis.NodeFilter,
    CustomEvent: globalThis.CustomEvent,
    getComputedStyle: globalThis.getComputedStyle,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    HTMLButtonElement: globalThis.HTMLButtonElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    navigator: globalThis.navigator,
    act: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT,
};
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.HTMLButtonElement = dom.window.HTMLButtonElement;
globalThis.Element = dom.window.Element;
globalThis.Node = dom.window.Node;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.NodeFilter = dom.window.NodeFilter;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.HTMLInputElement = dom.window.HTMLInputElement;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const elementPrototype = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
elementPrototype.attachEvent ??= () => undefined;
elementPrototype.detachEvent ??= () => undefined;

import type { StageListTask } from './stage-list.ts';
import type { StagePlanListView as StagePlanListViewComponent } from '../../components/seo-plan/StagePlanListView.tsx';

type Root = import('react-dom/client').Root;
let act: typeof import('react').act;
let createElement: typeof import('react').createElement;
let useState: typeof import('react').useState;
let createRoot: typeof import('react-dom/client').createRoot;
let StagePlanListView: typeof StagePlanListViewComponent;
let planCheckStatus: typeof import('./plan-keymap.ts').planCheckStatus;

async function ensureLoaded(): Promise<void> {
    if (act) return;
    const React = await import('react');
    const reactDom = await import('react-dom/client');
    const view = createRequire(import.meta.url)('../../components/seo-plan/StagePlanListView.tsx') as typeof import('../../components/seo-plan/StagePlanListView.tsx');
    const keymap = await import('./plan-keymap.ts');
    (globalThis as { React: typeof React }).React = React;
    act = React.act;
    createElement = React.createElement;
    useState = React.useState;
    createRoot = reactDom.createRoot;
    StagePlanListView = view.StagePlanListView;
    planCheckStatus = keymap.planCheckStatus;
}

function task(overrides: Partial<StageListTask> & Pick<StageListTask, 'id' | 'title'>): StageListTask {
    return {
        status: 'todo',
        stage: 'backlog',
        position: null,
        parentTaskId: null,
        createdAt: '2026-10-02T15:00:00.000Z',
        category: null,
        basecamp: false,
        recurring: false,
        ...overrides,
    };
}

const seed: StageListTask[] = [
    task({ id: 'kickoff', title: 'Kickoff call recap', stage: 'onboarding', position: 1 }),
    task({ id: 'done', title: 'Finished onboarding', stage: 'onboarding', position: 6, status: 'done' }),
    task({ id: 'pillar', title: 'Citations cleanup', stage: 'onboarding', position: 2 }),
    task({ id: 'child', title: 'Fix NAP', stage: 'onboarding', position: 1, parentTaskId: 'pillar' }),
    task({ id: 'sibling', title: 'Other citation', stage: 'onboarding', position: 2, parentTaskId: 'pillar' }),
    task({
        id: 'kitchen',
        title: 'Service page refresh: Kitchen remodeling',
        stage: 'backlog',
        position: 3,
        dueDate: '2026-10-17',
        status: 'in_progress',
        blockedReason: 'Waiting on the client',
    }),
    task({ id: 'later', title: 'Later backlog', stage: 'backlog', position: 5 }),
];

function key(target: EventTarget, keyName: string, init: KeyboardEventInit = {}) {
    const event = new dom.window.KeyboardEvent('keydown', {
        key: keyName,
        bubbles: true,
        cancelable: true,
        ...init,
    });
    target.dispatchEvent(event);
    return event;
}

function setValue(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function focusedRow(): string | null {
    return document.querySelector('[data-plan-focused="true"]')?.getAttribute('data-plan-row') ?? null;
}

function rowUrl(taskId: string): HTMLInputElement | null {
    const found = document.querySelector(
        `[data-plan-row="${taskId}"] input[aria-label="Live URL"], [data-plan-row="${taskId}"] input[aria-label="Edit live URL"]`,
    );
    return found instanceof dom.window.HTMLInputElement ? found : null;
}

function addInput(): HTMLInputElement {
    const found = document.querySelector('input[data-add]');
    assert.ok(found instanceof dom.window.HTMLInputElement);
    return found;
}

function searchInput(): HTMLInputElement {
    const found = document.querySelector('[data-plan-search]');
    assert.ok(found instanceof dom.window.HTMLInputElement);
    return found;
}

function Harness({
    onOpen,
    onClose,
    onAdd,
    onTimer,
    checks,
    onReorder,
}: {
    onOpen: (id: string) => void;
    onClose: () => void;
    onAdd: () => void;
    onTimer: (id: string) => void;
    checks: string[];
    onReorder: (move: { taskId: string; index: number; projectGroup?: string }) => Promise<void>;
}) {
    const [tasks, setTasks] = useState(seed);
    const [query, setQuery] = useState('');
    const [panelId, setPanelId] = useState<string | null>(null);
    return createElement(StagePlanListView, {
        tasks,
        query,
        onQueryChange: setQuery,
        onOpenTask: (id) => {
            setPanelId(id);
            onOpen(id);
        },
        onClosePanel: () => {
            setPanelId(null);
            onClose();
        },
        onAddTasks: async () => { onAdd(); },
        onReorder,
        onSetLiveUrl: async () => null,
            onToggleCheck: (id) => {
            checks.push(id);
            setTasks(current => current.map(item => (
                item.id === id
                    ? {
                        ...item,
                        status: planCheckStatus(item.status),
                        completedAt: item.status === 'done' ? null : '2026-10-20T12:00:00.000Z',
                        blockedReason: item.status === 'done' ? item.blockedReason : null,
                    }
                    : item
            )));
        },
        onRowTimer: onTimer,
        today: '2026-10-20',
        panelTaskId: panelId,
    });
}

async function mount(): Promise<{ root: Root; opens: string[]; closes: number[]; adds: number[]; timers: string[]; checks: string[]; moves: { taskId: string; index: number; projectGroup?: string }[] }> {
    await ensureLoaded();
    document.body.replaceChildren();
    const opens: string[] = [];
    const closes: number[] = [];
    const adds: number[] = [];
    const timers: string[] = [];
    const checks: string[] = [];
    const moves: { taskId: string; index: number; projectGroup?: string }[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
        root.render(createElement(Harness, {
            onOpen: id => { opens.push(id); },
            onClose: () => { closes.push(1); },
            onAdd: () => { adds.push(1); },
            onTimer: id => { timers.push(id); },
            checks,
            onReorder: async move => { moves.push(move); },
        }));
    });
    return { root, opens, closes, adds, timers, checks, moves };
}

test.after(() => {
    globalThis.window = previous.window;
    globalThis.MutationObserver = previous.MutationObserver;
    globalThis.NodeFilter = previous.NodeFilter;
    globalThis.CustomEvent = previous.CustomEvent;
    globalThis.getComputedStyle = previous.getComputedStyle;
    globalThis.document = previous.document;
    globalThis.HTMLElement = previous.HTMLElement;
    globalThis.HTMLInputElement = previous.HTMLInputElement;
    globalThis.HTMLButtonElement = previous.HTMLButtonElement;
    globalThis.Element = previous.Element;
    globalThis.Node = previous.Node;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previous.act;
});

test('shortcuts stay off in text fields, and escape still runs the field', async () => {
    const { root, adds, checks, opens } = await mount();
    try {
        await act(async () => { key(window, 'j'); });
        assert.equal(focusedRow(), 'kickoff');

        await act(async () => { key(window, 'c'); });
        const add = addInput();
        for (const name of ['c', 'j', 'k', 'x', 'u', 't', '/', '[', ']', '?', 'ArrowLeft', 'ArrowRight']) {
            await act(async () => { key(add, name, name === '?' ? { shiftKey: true } : {}); });
        }
        assert.equal(document.activeElement, add);
        assert.equal(focusedRow(), 'kickoff');
        assert.deepEqual(checks, []);
        assert.equal(document.querySelector('[data-plan-shortcuts]'), null);
        assert.equal(document.querySelector('[data-live-url] input'), null);

        await act(async () => { key(add, 'Tab'); });
        const liveAdd = addInput();
        await act(async () => { setValue(liveAdd, 'Write the kitchen page'); });
        await act(async () => { key(liveAdd, 'Enter'); });
        assert.equal(adds.length, 1);
        assert.deepEqual(opens, []);

        const search = searchInput();
        await act(async () => {
            search.focus();
            setValue(search, 'kick');
        });
        assert.equal(search.value, 'kick');
        await act(async () => { key(search, 'j'); });
        assert.equal(focusedRow(), 'kickoff');
        await act(async () => { key(search, 'x'); });
        assert.deepEqual(checks, []);
        await act(async () => { key(search, 'Escape'); });
        assert.equal(searchInput().value, '');
        assert.notEqual(document.activeElement, searchInput());

        await act(async () => { key(window, 'j'); });
        await act(async () => { key(window, 'u'); });
        const url = rowUrl('pillar');
        assert.ok(url instanceof dom.window.HTMLInputElement);
        const before = checks.length;
        await act(async () => { key(url, 'x'); });
        assert.equal(checks.length, before);
        await act(async () => { key(url, 'Escape'); });
        assert.equal(rowUrl('pillar'), null);
    } finally {
        await act(async () => { root.unmount(); });
    }
});

test('escape clears a search that is not focused, after the panel is closed', async () => {
    const { root, closes } = await mount();
    try {
        const search = searchInput();
        await act(async () => {
            search.focus();
            setValue(search, 'kitchen');
        });
        assert.equal(searchInput().value, 'kitchen');
        await act(async () => { key(window, 'j'); });
        await act(async () => { key(window, 'Enter'); });
        await act(async () => { key(window, 'Escape'); });
        assert.equal(closes.length, 1);
        assert.equal(searchInput().value, 'kitchen');
        await act(async () => { key(window, 'Escape'); });
        assert.equal(searchInput().value, '');
    } finally {
        await act(async () => { root.unmount(); });
    }
});

test('Alt and arrow keys move the focused task within its project group', async () => {
    const { root, moves } = await mount();
    try {
        await act(async () => { key(window, 'j'); });
        assert.equal(focusedRow(), 'kickoff');
        await act(async () => { key(window, 'ArrowDown', { altKey: true }); });
        assert.deepEqual(moves.map(({ taskId, index, projectGroup }) => [taskId, index, projectGroup]),
            [['kickoff', 1, 'no-project']]);
    } finally {
        await act(async () => { root.unmount(); });
    }
});
