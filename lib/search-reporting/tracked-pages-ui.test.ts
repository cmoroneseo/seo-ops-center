import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { TrackedPages } from '../../components/approved/TrackedPages.tsx';
import { eachDate, PAGE_TYPES } from './tracked-pages.ts';
import { ptToday } from '../sync/months.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

function mount(t: TestContext) {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'http://localhost/workspace/client-1',
        pretendToBeVisual: true,
    });
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
        localStorage: globalThis.localStorage,
        HTMLElement: globalThis.HTMLElement,
    };
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    globalThis.localStorage = dom.window.localStorage;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.HTMLInputElement = dom.window.HTMLInputElement;
    globalThis.Event = dom.window.Event;
    const elementPrototype = dom.window.HTMLElement.prototype as HTMLElement & { attachEvent?: () => void; detachEvent?: () => void };
    elementPrototype.attachEvent ??= () => {};
    elementPrototype.detachEvent ??= () => {};
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        container.remove();
        dom.window.close();
        globalThis.window = previous.window;
        globalThis.document = previous.document;
        globalThis.localStorage = previous.localStorage;
        globalThis.HTMLElement = previous.HTMLElement;
    });
    return { container, root };
}


test('shared launch pages survive reload while a comparison is local to the viewer', async t => {
    const {root,container} = mount(t);
    const calls: string[] = [];
    const tracked = ['Heating','Air Conditioning'].map(title=>({
        title, page_type:'Service page',page_key:'luxurioushvacinc.com/our-services/'+title.toLowerCase().replaceAll(' ','-'),
        tracking_mode:'launch', event_date:null,
    }));
    t.mock.method(globalThis,'fetch',async (_url: RequestInfo|URL, init?:RequestInit)=>{
        calls.push(init?.method ?? 'GET');
        return Response.json({domain:'luxurioushvacinc.com',tracked,views:[],published:[],results:{connected:true,byId:{}},canEdit:false});
    });
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'pilot'}));});
    const checks=Array.from(container.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
    assert.equal(checks.length,2);
    assert.equal(container.querySelector('button[aria-label^="Stop tracking"]'),null);
    for(const checkbox of checks) await act(async()=>checkbox.click());
    await act(async()=>Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='Compare pages (2)')!.click());
    assert.match(container.textContent??'',/Compare pages from launch/);
    assert.match(container.textContent??'',/launch date/);
    assert.match(container.innerHTML,/First 14 days/);
    assert.deepEqual(calls,['GET']);
    await act(async()=>{root.render(createElement(TrackedPages,{key:'reload',clientId:'pilot'}));});
    assert.equal(container.querySelectorAll('input[type=checkbox]').length,2);
    assert.equal(container.querySelectorAll('input:checked').length,0);
});

test('a non-Luxurious client can open tracked pages and sees Search Console or domain states', async t => {
    const {root,container} = mount(t);
    t.mock.method(globalThis,'fetch',async ()=>Response.json({
        domain:'12voltpower.com',
        domainNeeded:false,
        tracked:[{title:'Inverter Chargers',page_type:'Other',page_key:'12voltpower.com/inverter-chargers',tracking_mode:'optimization',event_date:'2026-11-01'}],
        views:[],
        published:[],
        results:{connected:false,byId:{}},
        canEdit:true,
    }));
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'12-volt'}));});
    assert.match(container.textContent??'',/Inverter Chargers/);
    assert.match(container.textContent??'',/Connect Search Console to see performance/);
    assert.match(container.innerHTML,/Last 14 days/);
    await act(async()=>Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='Track pages')!.click());
    assert.match(container.textContent??'',/Existing live URL/);
});

test('before vs after comparison shows pre and post totals with partial coverage', async t => {
    const {root,container} = mount(t);
    const daily = [
        {date:'2026-10-30',clicks:2,impressions:20,position:8},
        {date:'2026-10-31',clicks:2,impressions:20,position:8},
        {date:'2026-11-01',clicks:5,impressions:25,position:6},
        {date:'2026-11-02',clicks:5,impressions:25,position:6},
    ];
    t.mock.method(globalThis,'fetch',async ()=>Response.json({
        domain:'12voltpower.com',
        tracked:[{title:'Inverter Chargers',page_type:'Other',page_key:'12voltpower.com/inverter-chargers',tracking_mode:'optimization',event_date:'2026-11-01'}],
        views:[],
        published:[],
        results:{connected:true,byId:{},daily:{'12voltpower.com/inverter-chargers':daily},
            ga4Daily:{'12voltpower.com/inverter-chargers':[
                {date:'2026-10-17',keyEvents:2}, {date:'2026-10-31',keyEvents:2},
                {date:'2026-11-01',keyEvents:6}, {date:'2026-11-15',keyEvents:2},
            ]}},
        canEdit:false,
    }));
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'12-volt'}));});
    await act(async()=>container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await act(async()=>Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='Before vs after (1)')!.click());
    assert.match(container.textContent??'',/Before vs after/);
    assert.match(container.textContent??'',/Pre-edit/);
    assert.match(container.textContent??'',/Post-edit/);
    assert.match(container.textContent??'',/of 60 days/);
    const metric = Array.from(container.querySelectorAll('dt')).find(dt => dt.textContent === 'Key events')?.parentElement;
    assert.ok(metric);
    assert.equal(metric.querySelector('dd')?.textContent, '4 → 8');
    assert.equal(metric.querySelector('small')?.textContent, '+100%');
    const windowSelect = Array.from(container.querySelectorAll('select')).find(select => select.previousSibling?.textContent?.includes('Measurement window') || select.parentElement?.textContent?.includes('Measurement window'));
    assert.ok(windowSelect);
    await act(async()=>{ windowSelect!.value = '14'; windowSelect!.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.match(container.textContent??'',/of 14 days/);
    assert.equal(metric.querySelector('dd')?.textContent, '2 → 6');
    assert.equal(metric.querySelector('small')?.textContent, '+200%');
});

const heating = { title:'Heating', page_type:'Service page', page_key:'example-hvac.test/services/heating', launch_date:null as string|null };

async function renderPages(t: TestContext, payload: Record<string, unknown>, posts: unknown[] = []) {
    const {root,container} = mount(t);
    t.mock.method(globalThis,'fetch',async (_url: RequestInfo|URL, init?:RequestInit)=>{
        if ((init?.method ?? 'GET') === 'POST') {
            posts.push(JSON.parse(String(init?.body)));
            return Response.json({});
        }
        return Response.json({domain:'example-hvac.test',views:[],published:[],results:{connected:true,byId:{}}, ...payload});
    });
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'client-1'}));});
    return container;
}

test('Key events follows Clicks and preserves missing and measured zero across calendar changes', async t => {
    const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const tracked = [
        { ...heating, tracking_mode: 'optimization', event_date: ago(2) },
        { ...heating, title: 'Cooling', page_key: 'example-hvac.test/cooling', launch_date: ago(2) },
        { ...heating, title: 'Plumbing', page_key: 'example-hvac.test/plumbing' },
    ];
    const container = await renderPages(t, { tracked, canEdit: false, results: {
        connected: true, byId: {},
        ga4Daily: {
            [heating.page_key]: [{ date: ago(27), keyEvents: 1234 }, { date: ago(28), keyEvents: 88 }],
            [tracked[1].page_key]: [{ date: ago(3), keyEvents: 42 }, { date: ago(2), keyEvents: 0 }],
        },
    } });
    const headers = Array.from(container.querySelectorAll('thead th'));
    assert.equal(headers.length, 13);
    const column = headers.findIndex(th => th.textContent === 'Key events');
    assert.equal(headers[column - 1].textContent, 'Clicks');
    assert.equal(headers[column + 3].textContent, 'Impressions');
    assert.match(headers[column].getAttribute('title')!, /GA4.*organic/);
    const values = () => Array.from(container.querySelectorAll<HTMLTableRowElement>('tbody tr'), row => row.cells[column].textContent);
    assert.deepEqual(values(), [(1234).toLocaleString(), '0', '—']);
    const calendar = container.querySelector<HTMLSelectElement>('select[aria-label="Calendar window"]')!;
    await act(async () => {
        calendar.value = '7';
        calendar.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(values(), ['—', '0', '—']);
});

test('launch comparisons include day one and the last selected day, leaving unmeasured pages blank', async t => {
    const tracked = [heating, { ...heating, title: 'Cooling', page_key: 'example-hvac.test/cooling' }]
        .map(page => ({ ...page, launch_date: '2026-11-01' }));
    const container = await renderPages(t, { tracked, canEdit: false, results: {
        connected: true, byId: {}, ga4Daily: { [heating.page_key]: [
            { date: '2026-10-31', keyEvents: 100 }, { date: '2026-11-01', keyEvents: 5 },
            { date: '2026-11-14', keyEvents: 2 }, { date: '2026-11-15', keyEvents: 3 },
        ] },
    } });
    for (const box of container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) await act(async () => box.click());
    await act(async () => Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Compare pages (2)')!.click());
    const values = () => Array.from(container.querySelectorAll('dt')).filter(dt => dt.textContent === 'Key events')
        .map(dt => dt.nextElementSibling?.textContent);
    assert.deepEqual(values(), ['10', '—']);
    const select = container.querySelector('select')!;
    await act(async () => {
        select.value = '14';
        select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(values(), ['7', '—']);
});

test('editors can set, edit, and clear a launch date from the Published column', async t => {
    const posts: unknown[] = [];
    const container = await renderPages(t, { tracked:[heating], canEdit:true }, posts);
    const setDate = Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Set date');
    assert.ok(setDate);
    await act(async()=>setDate.click());
    const input = container.querySelector<HTMLInputElement>('input[type=date]');
    assert.ok(input);
    await act(async()=>{ input.value = '2026-11-02'; });
    await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Save')!.click());
    assert.deepEqual(posts,[{action:'set_date',key:heating.page_key,launchDate:'2026-11-02'}]);
});

test('editors can reopen a custom launch date and clear it', async t => {
    const posts: unknown[] = [];
    const container = await renderPages(t, {
        tracked:[{...heating, launch_date:'2026-11-02'}], canEdit:true,
    }, posts);
    const dateButton = Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='2026-11-02');
    assert.ok(dateButton);
    await act(async()=>dateButton.click());
    await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Clear')!.click());
    assert.deepEqual(posts,[{action:'set_date',key:heating.page_key,launchDate:null}]);
});

test('viewers see a read-only launch date and cannot open the date setter', async t => {
    const container = await renderPages(t, { tracked:[heating], canEdit:false });
    assert.match(container.textContent??'',/Launch date needed/);
    assert.equal(Array.from(container.querySelectorAll('button')).some(button=>button.textContent==='Set date'), false);
    assert.equal(container.querySelector('input[type=date]'), null);
});

test('a published deliverable date is shown when the tracked page has no custom launch date', async t => {
    const container = await renderPages(t, {
        tracked:[heating],
        published:[{id:'piece',title:'Heating',published_url:'https://www.example-hvac.test/services/heating',delivered_on:'2026-10-08'}],
        canEdit:true,
    });
    assert.match(container.textContent??'',/2026-10-08/);
    assert.equal(container.textContent?.includes('Set date'), false);
    assert.equal(container.textContent?.includes('Launch date needed'), false);
});

test('a saved launch date unlocks Search Console totals', async t => {
    const today = new Date().toISOString().slice(0,10);
    const container = await renderPages(t, {
        tracked:[{...heating, launch_date:'2026-01-01'}],
        canEdit:true,
        results:{connected:true,byId:{},daily:{[heating.page_key]:[{date:today,clicks:12,impressions:40,position:4}]}},
    });
    assert.match(container.textContent??'',/2026-01-01/);
    assert.match(container.textContent??'',/12/);
    assert.match(container.textContent??'',/40/);
});

test('missing Search Console days stay blank after a launch date is set', async t => {
    const container = await renderPages(t, {
        tracked:[{...heating, launch_date:'2026-01-01'}],
        canEdit:false,
        results:{connected:true,byId:{},daily:{}},
    });
    const cells = Array.from(container.querySelectorAll('td')).map(cell=>cell.textContent);
    assert.equal(cells.includes('0'), false);
    assert.equal(cells.filter(text=>text==='—').length >= 2, true);
});

test('editors can pick any canonical page type when tracking a URL and when editing a row', async t => {
    const posts: unknown[] = [];
    const container = await renderPages(t, { tracked:[{...heating, tracking_mode:'launch', event_date:'2026-11-02'}], canEdit:true }, posts);
    await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Track pages')!.click());
    const addType = Array.from(container.querySelectorAll('label')).find(label=>label.textContent?.startsWith('Page type'))?.querySelector('select');
    assert.ok(addType);
    assert.deepEqual(Array.from(addType!.options).map(option=>option.value), [...PAGE_TYPES]);
    const rowType = container.querySelector<HTMLSelectElement>('select[aria-label="Page type for Heating"]');
    assert.ok(rowType);
    assert.deepEqual(Array.from(rowType!.options).map(option=>option.value), [...PAGE_TYPES]);
    await act(async()=>{
        rowType!.value = 'Landing page';
        rowType!.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(posts,[{action:'edit',key:heating.page_key,pageType:'Landing page'}]);
});

test('viewers see a read-only page type and cannot change it', async t => {
    const container = await renderPages(t, { tracked:[heating], canEdit:false });
    assert.match(container.textContent??'',/Service page/);
    assert.equal(container.querySelector('select[aria-label="Page type for Heating"]'), null);
});

test('filter chips accept all eight canonical page types', async t => {
    const tracked = PAGE_TYPES.map((pageType, index) => ({
        title: pageType,
        page_type: pageType,
        page_key: 'example-hvac.test/pages/'+index,
        tracking_mode: 'launch',
        event_date: '2026-11-02',
    }));
    const container = await renderPages(t, { tracked, canEdit:false });
    for (const pageType of PAGE_TYPES) {
        const chip = Array.from(container.querySelectorAll('button')).find(button=>button.textContent?.startsWith(pageType+' ·'));
        assert.ok(chip, pageType);
        await act(async()=>chip!.click());
        const titles = Array.from(container.querySelectorAll('tbody strong')).map(node=>node.textContent);
        assert.deepEqual(titles, [pageType]);
    }
});

test('a missing client domain is shown without crashing the inventory', async t => {
    const {root,container} = mount(t);
    t.mock.method(globalThis,'fetch',async ()=>Response.json({
        domain:null,
        domainNeeded:true,
        tracked:[],
        views:[],
        published:[],
        results:{connected:false,byId:{}},
        canEdit:true,
    }));
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'no-domain'}));});
    assert.match(container.textContent??'',/Client domain needed/);
});

test('each tracked row shows its automatic checkpoint and explains the verdict independently of calendar totals', async t => {
    const verdicts = [
        { verdict: 'Win', checkpoint: 60, reason: 'Daily clicks doubled.' },
        { verdict: 'Needs CTR fix', checkpoint: 14, reason: 'CTR 1% vs 5% expected at average position 5.0.' },
        { verdict: 'Flat', checkpoint: 30, reason: 'Daily clicks stayed at 4.' },
        { verdict: 'Too early', checkpoint: null, reason: 'Waiting for 14 days.' },
    ];
    const tracked = verdicts.map((_, i) => ({ ...heating, page_key: heating.page_key + i }));
    const container = await renderPages(t, { tracked, canEdit: false, results: {
        connected: true, byId: {}, verdicts: Object.fromEntries(tracked.map((page, i) => [page.page_key, verdicts[i]])),
    } });
    const calendar = container.querySelector<HTMLSelectElement>('select[aria-label="Calendar window"]')!;
    await act(async () => {
        calendar.value = '7';
        calendar.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    const rows = Array.from(container.querySelectorAll('tbody tr'));
    assert.deepEqual(rows.map(row => row.querySelector('[title]')?.textContent),
        ['Win · 60d', 'Needs CTR fix · 14d', 'Flat · 30d', 'Too early']);
    for (const [i, row] of rows.entries()) assert.ok(row.querySelector('[title]')?.getAttribute('title')?.includes(verdicts[i].reason));
});

function buttonFor(container: HTMLElement, name: string) {
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="' + name + '"]');
    assert.ok(button, name);
    return button;
}

test('top queries load on expansion only, cache by window, and compare all query totals with the same page dates', async t => {
    const {root, container} = mount(t);
    const calls: URL[] = [];
    const daily = [
        { date: '2026-10-14', clicks: 1, impressions: 10, position: 9 },
        { date: '2026-10-15', clicks: 6, impressions: 50, position: 4 },
    ];
    const inventory = {
        tracked: [{ ...heating, tracking_mode: 'optimization', event_date: '2026-10-15' }],
        views: [], published: [], canEdit: false, domain: 'example-hvac.test',
        results: { connected: true, byId: {}, daily: { [heating.page_key]: daily } },
    };
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>(done => { resolve = done; });
    t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL) => {
        const request = new URL(String(url), 'https://app.test');
        calls.push(request);
        if (!request.pathname.endsWith('/queries')) return Response.json(inventory);
        if (request.searchParams.get('window') === '14') return Response.json({
            windows: { preStart: '2026-10-01', preEnd: '2026-10-14', postStart: '2026-10-15', postEnd: '2026-10-28' },
            totals: { pre: daily[0], post: daily[1] }, queries: [],
        });
        return pending;
    });
    await act(async () => root.render(createElement(TrackedPages, { clientId: 'pilot' })));
    const toggle = buttonFor(container, 'Top queries for Heating');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(calls.length, 1);
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.match(container.textContent!, /Loading queries/);
    const headerCount = container.querySelectorAll('thead th').length;
    assert.equal(headerCount, container.querySelector<HTMLTableRowElement>('tbody tr')!.cells.length);
    assert.equal(container.querySelector<HTMLTableCellElement>('td[colspan]')?.colSpan, headerCount);
    assert.equal(calls[1].pathname, '/api/search-reporting/tracked-pages/queries');
    assert.deepEqual(Object.fromEntries(calls[1].searchParams), {
        clientId: 'pilot', key: heating.page_key, window: '60', mode: 'optimization', date: '2026-10-15',
    });
    await act(async () => toggle.click());
    await act(async () => toggle.click());
    assert.equal(calls.length, 2);
    await act(async () => resolve(Response.json({
        windows: { preStart: '2026-08-16', preEnd: '2026-10-14', postStart: '2026-10-15', postEnd: '2026-12-13' },
        totals: { pre: daily[0], post: { clicks: 4, impressions: 20 } },
        queries: [{ query: 'heat pump', pre: { ...daily[0], ctr: 0.1 }, post: { clicks: 4, impressions: 20, ctr: 0.2, position: 6 },
            delta: { clicks: 3, impressions: 10, ctr: 0.1, position: 3 } }],
    })));
    assert.match(container.textContent!, /heat pump/);
    assert.match(container.textContent!, /\+3.0 better/);
    assert.match(container.textContent!, /\+5.0 better/);
    assert.match(container.textContent!, /anonymized queries/);
    await act(async () => toggle.click());
    assert.doesNotMatch(container.textContent!, /heat pump/);
    await act(async () => toggle.click());
    assert.equal(calls.length, 2);
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Query window for Heating"]')!;
    for (const days of ['14', '60']) {
        await act(async () => {
            select.value = days;
            select.dispatchEvent(new window.Event('change', { bubbles: true }));
        });
        if (days === '14') {
            assert.match(container.textContent!, /No query data/);
            assert.doesNotMatch(container.textContent!, /anonymized queries/);
        }
    }
    assert.match(container.textContent!, /heat pump/);
    assert.equal(calls.length, 3);
});

test('launch queries can retry a failed read and show a dash for unavailable lift', async t => {
    const {root, container} = mount(t);
    let attempts = 0;
    t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL) => {
        if (!String(url).includes('/queries?')) return Response.json({
            tracked: [{ ...heating, launch_date: '2026-10-15' }], views: [], published: [],
            domain: 'example-hvac.test', results: { connected: true, byId: {} }, canEdit: false,
        });
        if (++attempts === 1) return new Response(null, { status: 503 });
        return Response.json({
            windows: { preStart: '2026-08-16', preEnd: '2026-10-14', postStart: '2026-10-15', postEnd: '2026-12-13' },
            totals: { pre: { clicks: 0, impressions: 0 }, post: { clicks: 4, impressions: 20 } },
            queries: [{ query: 'heat pump', pre: null, post: { clicks: 4, impressions: 20, ctr: 0.2, position: 6 },
                delta: { clicks: null, impressions: null, ctr: null, position: null } }],
        });
    });
    await act(async () => root.render(createElement(TrackedPages, { clientId: 'pilot' })));
    await act(async () => buttonFor(container, 'Top queries for Heating').click());
    assert.match(container.querySelector('[role="alert"]')!.textContent!, /Could not load queries/);
    await act(async () => buttonFor(container, 'Retry queries for Heating').click());
    const row = container.querySelector('td table tbody tr')!;
    assert.match(row.textContent!, /heat pump/);
    assert.match(row.textContent!, /20(\.0+)?%/);
    assert.equal(row.lastElementChild?.textContent, '—');
    assert.equal(attempts, 2);
});

test('untracking requires inline confirmation, and cancel leaves the page tracked', async t => {
    const posts: unknown[] = [];
    const container = await renderPages(t, { tracked: [heating], canEdit: true }, posts);
    await act(async () => buttonFor(container, 'Stop tracking Heating').click());
    assert.deepEqual(posts, []);
    await act(async () => buttonFor(container, 'Cancel untrack Heating').click());
    assert.deepEqual(posts, []);
    assert.equal(container.querySelector('[aria-label="Confirm untrack Heating"]'), null);
    await act(async () => buttonFor(container, 'Stop tracking Heating').click());
    await act(async () => buttonFor(container, 'Confirm untrack Heating').click());
    assert.deepEqual(posts, [{ action: 'remove', key: heating.page_key }]);
});

const utcToday = () => new Date().toISOString().slice(0, 10);
const shiftDay = (day: string, days: number) =>
    new Date(Date.parse(day + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const leadRows = [
    { date: '2026-10-17', calls: 50, qualifiedCalls: 10, forms: 40, textMessages: 0 },
    { date: '2026-10-18', calls: 2, qualifiedCalls: 1, forms: 4, textMessages: 1 },
    { date: '2026-11-01', calls: 3, qualifiedCalls: 2, forms: 1, textMessages: 0 },
    { date: '2026-11-14', calls: 1, qualifiedCalls: 1, forms: 1, textMessages: 0 },
    { date: '2026-11-15', calls: 80, qualifiedCalls: 10, forms: 40, textMessages: 0 },
];
const whatConverts = {
    syncStatus: 'ok', coveredDates: eachDate('2026-10-17', '2026-11-15'),
    daily: { [heating.page_key]: leadRows, 'example-hvac.test/cooling': [] },
};

function leadCells(container: HTMLElement) {
    const headers = Array.from(container.querySelectorAll('thead th'));
    const column = headers.findIndex(th => th.textContent === 'Calls');
    assert.equal(headers[column - 1].textContent, 'Key events');
    assert.equal(headers[column + 1].textContent, 'Forms');
    assert.match(headers[column].title, /WhatConverts.*organic search.*GBP excluded/);
    return Array.from(container.querySelectorAll<HTMLTableRowElement>('tbody tr'), row =>
        [row.cells[column].textContent, row.cells[column + 1].textContent, row.cells[column].title]);
}

async function selectDays(select: HTMLSelectElement, days: string) {
    await act(async () => {
        select.value = days;
        select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
}

test('Clicks and Key events keep the main UTC calendar window', async t => {
    const today = utcToday();
    const start = shiftDay(today, -27);
    const before = shiftDay(today, -28);
    const yesterday = shiftDay(today, -1);
    const container = await renderPages(t, {
        calendarEnd: yesterday,
        tracked: [{ ...heating, tracking_mode: 'optimization', event_date: before }],
        results: {
            connected: true, byId: {},
            daily: { [heating.page_key]: [
                { date: before, clicks: 100, impressions: 400, position: 8 },
                { date: start, clicks: 10, impressions: 40, position: 5 },
                { date: today, clicks: 5, impressions: 20, position: 4 },
            ] },
            ga4Daily: { [heating.page_key]: [
                { date: before, keyEvents: 50 }, { date: start, keyEvents: 3 }, { date: today, keyEvents: 4 },
            ] },
        },
    });
    const headers = Array.from(container.querySelectorAll('thead th'));
    const clicks = headers.findIndex(th => th.textContent === 'Clicks');
    const keyEvents = headers.findIndex(th => th.textContent === 'Key events');
    const impressions = headers.findIndex(th => th.textContent === 'Impressions');
    const row = container.querySelector('tbody tr')!;
    assert.equal(row.cells[clicks].textContent, '15');
    assert.equal(row.cells[keyEvents].textContent, '7');
    assert.equal(row.cells[impressions].textContent, '60');
    assert.doesNotMatch(container.textContent!, /Through /);
    const trend = row.cells[headers.findIndex(th => th.textContent === 'Trend')].textContent;
    assert.equal(trend, '-85%');
});

test('Calls and Forms follow the calendar with qualified calls and measured zeros', async t => {
    const today = utcToday();
    const pacific = ptToday(new Date());
    const start28 = shiftDay(today, -27);
    const leadRowsToday = [
        { date: shiftDay(start28, -1), calls: 50, qualifiedCalls: 10, forms: 40, textMessages: 0 },
        { date: start28, calls: 2, qualifiedCalls: 1, forms: 4, textMessages: 1 },
        { date: shiftDay(today, -14), calls: 3, qualifiedCalls: 2, forms: 1, textMessages: 0 },
        { date: shiftDay(pacific, -1), calls: 1, qualifiedCalls: 1, forms: 1, textMessages: 0 },
        { date: pacific, calls: 80, qualifiedCalls: 10, forms: 40, textMessages: 0 },
        { date: today, calls: 80, qualifiedCalls: 10, forms: 40, textMessages: 0 },
    ];
    const coveredThroughYesterday = eachDate(shiftDay(start28, -1), shiftDay(pacific, -1));
    const liveConverts = {
        syncStatus: 'ok', coveredDates: coveredThroughYesterday,
        daily: { [heating.page_key]: leadRowsToday, 'example-hvac.test/cooling': [] },
    };
    const tracked = [{ ...heating, tracking_mode: 'optimization' }, { ...heating, title: 'Cooling', page_key: 'example-hvac.test/cooling' }];
    const container = await renderPages(t, { tracked, results: { connected: false, byId: {}, whatConverts: liveConverts } });
    const expected28 = leadRowsToday.filter(row => row.date >= start28 && row.date < pacific)
        .reduce((sum, row) => ({ calls: sum.calls + row.calls, forms: sum.forms + row.forms, qualified: sum.qualified + row.qualifiedCalls }),
            { calls: 0, forms: 0, qualified: 0 });
    assert.deepEqual(leadCells(container).map(row => row.slice(0, 2)),
        [[String(expected28.calls), String(expected28.forms)], ['0', '0']]);
    assert.match(leadCells(container)[0][2]!, new RegExp('Counting ' + start28 + ' through ' + shiftDay(pacific, -1)));
    assert.match(leadCells(container)[0][2]!, /Incomplete Pacific day omitted/);
    assert.match(leadCells(container)[0][2]!, /organic search.*GBP excluded/);
    assert.match(leadCells(container)[0][2]!, new RegExp('60s\\+.*' + expected28.qualified + '$'));
    const calendar = container.querySelector<HTMLSelectElement>('[aria-label="Calendar window"]')!;
    await selectDays(calendar, '7');
    const start7 = shiftDay(today, -6);
    const expected7 = leadRowsToday.filter(row => row.date >= start7 && row.date < pacific)
        .reduce((sum, row) => ({ calls: sum.calls + row.calls, forms: sum.forms + row.forms }), { calls: 0, forms: 0 });
    assert.deepEqual(leadCells(container)[0].slice(0, 2), [String(expected7.calls), String(expected7.forms)]);
    await selectDays(calendar, '90');
    assert.deepEqual(leadCells(container).map(row => row.slice(0, 2)), [['—', '—'], ['—', '—']]);
});

test('calendar Calls and Forms stay blank when yesterday Pacific is uncovered', async t => {
    const pacific = ptToday(new Date());
    const container = await renderPages(t, { tracked: [{ ...heating, tracking_mode: 'optimization' }], results: {
        connected: false, byId: {}, whatConverts: {
            syncStatus: 'ok', coveredDates: eachDate(shiftDay(pacific, -40), shiftDay(pacific, -2)),
            daily: { [heating.page_key]: [{ date: shiftDay(pacific, -2), calls: 4, qualifiedCalls: 1, forms: 2, textMessages: 0 }] },
        },
    } });
    assert.deepEqual(leadCells(container)[0].slice(0, 2), ['—', '—']);
});

for (const syncStatus of ['missing', 'unmapped', 'never_synced', 'invalid_profile_410', 'error', 'unavailable']) {
    test('Calls and Forms stay blank when WhatConverts is ' + syncStatus, async t => {
        const container = await renderPages(t, { tracked: [heating], results: {
            connected: false, byId: {}, whatConverts: syncStatus === 'missing' ? undefined : { ...whatConverts, syncStatus },
        } });
        assert.deepEqual(leadCells(container)[0].slice(0, 2), ['—', '—']);
        if (syncStatus === 'error') assert.match(container.textContent!, /WhatConverts sync failed/);
        if (syncStatus === 'invalid_profile_410') assert.match(container.textContent!, /profile invalid or unavailable \(410\)/);
    });
}

function leadMetric(container: HTMLElement, name: string) {
    const dt = Array.from(container.querySelectorAll('dt')).find(node => node.textContent === name)!;
    const value = dt.parentElement!.querySelector('dd')!;
    return [value.textContent, dt.parentElement!.querySelector('small')?.textContent, value.title];
}

test('Before vs after uses exact lead windows, qualification and lift', async t => {
    const container = await renderPages(t, {
        tracked: [{ ...heating, tracking_mode: 'optimization', event_date: '2026-11-01' }],
        results: { connected: true, byId: {}, whatConverts },
    });
    await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await act(async () => Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Before vs after (1)')!.click());
    assert.deepEqual(leadMetric(container, 'Calls').slice(0, 2), ['— → —', '—']);
    await selectDays(container.querySelector('select')!, '14');
    assert.deepEqual(leadMetric(container, 'Calls').slice(0, 2), ['2 → 4', '+100%']);
    assert.deepEqual(leadMetric(container, 'Forms').slice(0, 2), ['4 → 2', '-50%']);
    assert.match(leadMetric(container, 'Calls')[2]!, /60s\+.*1 → 3$/);
});

test('Launch includes first and last day leads and excludes pre-launch calls and forms', async t => {
    const tracked = [heating, { ...heating, title: 'Cooling', page_key: 'example-hvac.test/cooling' }]
        .map(page => ({ ...page, launch_date: '2026-11-01' }));
    const container = await renderPages(t, { tracked, results: { connected: false, byId: {}, whatConverts } });
    assert.deepEqual(leadCells(container)[0].slice(0, 2), ['—', '—']);
    for (const box of container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) await act(async () => box.click());
    await act(async () => Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Compare pages (2)')!.click());
    assert.equal(leadMetric(container, 'Forms')[0], '—');
    await selectDays(container.querySelector('select')!, '14');
    assert.equal(leadMetric(container, 'Calls')[0], '4');
    assert.match(leadMetric(container, 'Calls')[2]!, /60s\+.*3$/);
    assert.equal(leadMetric(container, 'Forms')[0], '2');
    assert.equal(leadMetric(container.querySelectorAll('section')[1], 'Calls')[0], '0');
});

test('tracked sales columns appear only for positive totals in the selected window', async t => {
    const { root, container } = mount(t);
    const page_key = 'shop.test/boots';
    const date = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
    let sales;
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        domain: 'shop.test', tracked: [{ title: 'Boots', page_key, page_type: 'Product page', tracking_mode: 'optimization' }],
        views: [], published: [], canEdit: false, results: { connected: false, byId: {}, sales },
    }));
    for (const purchases of [undefined, 0, 2]) {
        sales = purchases == null ? undefined : { [page_key]: [{ date, purchases, revenue: purchases * 12.25 }] };
        await act(async () => root.render(createElement(TrackedPages, { key: String(purchases), clientId: 'shop' })));
        assert.equal(container.textContent?.includes('Purchases'), !!purchases);
        assert.equal(container.textContent?.includes('Revenue ($)'), !!purchases);
    }
    assert.ok(container.textContent?.includes('$24.50'));
    const select = container.querySelector<HTMLSelectElement>('[aria-label="Calendar window"]')!;
    await act(async () => {
        select.value = '7';
        select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.doesNotMatch(container.textContent!, /Purchases|Revenue/);
});

test('newly seen preview distinguishes disabled, unavailable, skipped and empty results without any tracking actions', async t => {
    const { root, container } = mount(t);
    const methods: string[] = [];
    let payload: unknown;
    t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET');
        if (String(url) === '/api/search-reporting/tracked-pages/new-pages?clientId=client-1') return Response.json(payload);
        return Response.json({ newPagePreviewEnabled: true, domain: 'example.com', views: [], tracked: [], published: [],
            results: { connected: true, byId: {} }, canEdit: false });
    });
    async function render(value: unknown) {
        payload = value;
        await act(async () => { root.render(createElement(TrackedPages, { key: methods.length, clientId: 'client-1' })); });
        return container.querySelector('section[aria-label="Newly seen pages (preview)"]');
    }
    assert.equal(await render({ enabled: false }), null);
    const stale = await render({ enabled: true, status: 'unavailable', reason: 'stale' });
    assert.match(stale?.textContent ?? '', /out of date/i);
    assert.doesNotMatch(stale?.textContent ?? '', /No newly seen pages/);
    const skipped = await render({ enabled: true, status: 'skipped', reason: 'inactive_client' });
    assert.match(skipped?.textContent ?? '', /inactive/i);
    const emptyGroup = { totalMatching: 0, capped: false, rows: [] };
    const ready = { enabled: true, status: 'ok', historyStart: '2025-01-01', windowStart: '2026-04-21',
        dataThrough: '2026-07-19', ...emptyGroup, products: emptyGroup };
    const empty = await render(ready);
    assert.match(empty?.textContent ?? '', /No newly seen pages/);
    assert.equal(empty?.querySelector('details'), null);
    const products = { totalMatching: 62, capped: true, rows: [
        { pageKey: 'example.com/product/boots', url: 'https://example.com/product/boots', firstSeen: '2026-07-11',
            clicks: 1, impressions: 12, alreadyTracked: false },
    ] };
    const productsOnly = await render({ ...ready, products });
    assert.doesNotMatch(productsOnly?.textContent ?? '', /No newly seen pages/);
    assert.equal(productsOnly?.querySelector('details summary')?.textContent, 'Product pages (62)');
    const panel = await render({ ...ready, products, totalMatching: 51, capped: true, rows: [
        { pageKey: 'example.com/blog', url: 'https://example.com/blog', firstSeen: '2026-07-10',
            clicks: 3, impressions: 20, alreadyTracked: true },
    ] });
    assert.ok(panel);
    assert.match(panel.textContent ?? '', /First Search Console impression/);
    assert.match(panel.textContent ?? '', /confirmed live date/);
    assert.match(panel.textContent ?? '', /1 of 51/);
    assert.doesNotMatch(panel.textContent ?? '', /Filtered out|noise rows|off-domain rows|invalid URLs/);
    const [main, productTable] = panel.querySelectorAll('table');
    assert.equal(main.closest('details'), null);
    assert.equal(main.querySelector('a')?.href, 'https://example.com/blog');
    assert.deepEqual(Array.from(main.querySelectorAll('td'), cell => cell.textContent),
        ['example.com/blog', '2026-07-10', '20', '3', 'Yes']);
    const details = productTable.closest('details');
    assert.ok(details);
    assert.equal(details.open, false);
    const summary = details.querySelector('summary')!;
    assert.equal(summary.textContent, 'Product pages (62)');
    summary.click();
    assert.equal(details.open, true);
    assert.match(details.textContent ?? '', /1 of 62/);
    for (const table of [main, productTable]) {
        assert.deepEqual(Array.from(table.querySelectorAll('th'), cell => cell.textContent),
            ['Page', 'First Search Console impression', 'Impressions', 'Clicks', 'Already tracked']);
    }
    assert.deepEqual(Array.from(productTable.querySelectorAll('td'), cell => cell.textContent),
        ['example.com/product/boots', '2026-07-11', '12', '1', 'No']);
    assert.equal(panel.querySelector('button,form,input'), null);
    assert.deepEqual(methods, Array(12).fill('GET'));
});
