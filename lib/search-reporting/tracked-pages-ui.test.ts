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
