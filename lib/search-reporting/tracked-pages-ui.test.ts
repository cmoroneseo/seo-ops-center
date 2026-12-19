import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { TrackedPages } from '../../components/approved/TrackedPages.tsx';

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
        title, page_type:'Service page',page_key:'luxurioushvacinc.com/our-services/'+title.toLowerCase().replaceAll(' ','-')
    }));
    t.mock.method(globalThis,'fetch',async (_url: RequestInfo|URL, init?:RequestInit)=>{
        calls.push(init?.method ?? 'GET');
        return Response.json({tracked,views:[],published:[],results:{connected:true,byId:{}},canEdit:false});
    });
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'pilot'}));});
    const checks=Array.from(container.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
    assert.equal(checks.length,2);
    assert.equal(container.querySelector('button[aria-label^="Stop tracking"]'),null);
    for(const checkbox of checks) await act(async()=>checkbox.click());
    await act(async()=>Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='Compare pages (2)')!.click());
    assert.match(container.textContent??'',/Compare pages from launch/);
    assert.match(container.textContent??'',/launch date/);
    assert.deepEqual(calls,['GET']);
    await act(async()=>{root.render(createElement(TrackedPages,{key:'reload',clientId:'pilot'}));});
    assert.equal(container.querySelectorAll('input[type=checkbox]').length,2);
    assert.equal(container.querySelectorAll('input:checked').length,0);
});

const heating = { title:'Heating', page_type:'Service page', page_key:'example-hvac.test/services/heating', launch_date:null as string|null };

async function renderPages(t: TestContext, payload: Record<string, unknown>, posts: unknown[] = []) {
    const {root,container} = mount(t);
    t.mock.method(globalThis,'fetch',async (_url: RequestInfo|URL, init?:RequestInit)=>{
        if ((init?.method ?? 'GET') === 'POST') {
            posts.push(JSON.parse(String(init?.body)));
            return Response.json({});
        }
        return Response.json(payload);
    });
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'client-1'}));});
    return container;
}

test('editors can set, edit, and clear a launch date from the Published column', async t => {
    const posts: unknown[] = [];
    const container = await renderPages(t, {
        tracked:[heating], views:[], published:[], results:{connected:true,byId:{}}, canEdit:true,
    }, posts);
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
        tracked:[{...heating, launch_date:'2026-11-02'}], views:[], published:[], results:{connected:true,byId:{}}, canEdit:true,
    }, posts);
    const dateButton = Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='2026-11-02');
    assert.ok(dateButton);
    await act(async()=>dateButton.click());
    await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Clear')!.click());
    assert.deepEqual(posts,[{action:'set_date',key:heating.page_key,launchDate:null}]);
});

test('viewers see a read-only launch date and cannot open the date setter', async t => {
    const container = await renderPages(t, {
        tracked:[heating], views:[], published:[], results:{connected:true,byId:{}}, canEdit:false,
    });
    assert.match(container.textContent??'',/Launch date needed/);
    assert.equal(Array.from(container.querySelectorAll('button')).some(button=>button.textContent==='Set date'), false);
    assert.equal(container.querySelector('input[type=date]'), null);
});

test('a published deliverable date is shown when the tracked page has no custom launch date', async t => {
    const container = await renderPages(t, {
        tracked:[heating],
        views:[],
        published:[{id:'piece',title:'Heating',published_url:'https://www.example-hvac.test/services/heating',delivered_on:'2026-10-08'}],
        results:{connected:true,byId:{}},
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
        views:[], published:[], canEdit:true,
        results:{connected:true,byId:{},daily:{[heating.page_key]:[{date:today,clicks:12,impressions:40,position:4}]}},
    });
    assert.match(container.textContent??'',/2026-01-01/);
    assert.match(container.textContent??'',/12/);
    assert.match(container.textContent??'',/40/);
});

test('missing Search Console days stay blank after a launch date is set', async t => {
    const container = await renderPages(t, {
        tracked:[{...heating, launch_date:'2026-01-01'}],
        views:[], published:[], canEdit:false,
        results:{connected:true,byId:{},daily:{}},
    });
    const cells = Array.from(container.querySelectorAll('td')).map(cell=>cell.textContent);
    assert.equal(cells.includes('0'), false);
    assert.equal(cells.filter(text=>text==='—').length >= 2, true);
});
