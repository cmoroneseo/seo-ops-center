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
        results:{connected:true,byId:{},daily:{'12voltpower.com/inverter-chargers':daily}},
        canEdit:false,
    }));
    await act(async()=>{root.render(createElement(TrackedPages,{clientId:'12-volt'}));});
    await act(async()=>container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await act(async()=>Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='Before vs after (1)')!.click());
    assert.match(container.textContent??'',/Before vs after/);
    assert.match(container.textContent??'',/Pre-edit/);
    assert.match(container.textContent??'',/Post-edit/);
    assert.match(container.textContent??'',/of 60 days/);
    const windowSelect = Array.from(container.querySelectorAll('select')).find(select => select.previousSibling?.textContent?.includes('Measurement window') || select.parentElement?.textContent?.includes('Measurement window'));
    assert.ok(windowSelect);
    await act(async()=>{ windowSelect!.value = '14'; windowSelect!.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.match(container.textContent??'',/of 14 days/);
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
