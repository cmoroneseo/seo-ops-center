import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { WhatConvertsSettings } from '@/components/workspace/WhatConvertsSettings';

const endpoint = '/api/clients/client-1/whatconverts';
const profile = {
    accountId: 123, profileId: 456, hostAliases: ['go.example.com'], syncStatus: 'ok',
    lastSyncedAt: '2026-11-15T22:00:00Z', lastError: null, syncedRanges: [],
};

async function mount(t: TestContext, responses: Response[]) {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/workspace/client-1' });
    const globals = { React, window: dom.window, document: dom.window.document, FormData: dom.window.FormData,
        IS_REACT_ACT_ENVIRONMENT: true };
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, globals);
    const calls: { method: string; url: string; body?: unknown }[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? 'GET', url, body: init?.body && JSON.parse(String(init.body)) });
        return responses.shift()!;
    });
    const container = document.getElementById('root')!;
    const root = createRoot(container);
    t.after(() => {
        act(() => root.unmount());
        dom.window.close();
        for (const key of Object.keys(globals)) {
            if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
    await act(async () => root.render(createElement(WhatConvertsSettings, { clientId: 'client-1' })));
    async function click(name: string) {
        const button = Array.from(container.querySelectorAll('button')).find(item => item.textContent === name);
        assert.ok(button, name);
        await act(async () => button.click());
    }
    const field = (name: string) => container.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
    return { container, calls, click, field };
}

test('WhatConverts members see profile, aliases, sync time and last error without edit controls', async t => {
    const { container, calls } = await mount(t, [Response.json({ canManageIntegrations: false,
        profile: { ...profile, syncStatus: 'invalid_profile_410', lastError: 'Profile unreadable.' } })]);
    assert.deepEqual(calls, [{ method: 'GET', url: endpoint, body: undefined }]);
    for (const text of ['123', '456', 'go.example.com', 'invalid or unavailable (410)', 'Profile unreadable.']) {
        assert.ok(container.textContent!.includes(text), text);
    }
    assert.equal(container.querySelector('time')?.dateTime, profile.lastSyncedAt);
    assert.equal(container.querySelector('input, button'), null);
});

test('WhatConverts managers save, edit, sync and confirm disconnect', async t => {
    const unsynced = { ...profile, syncStatus: 'never_synced', lastSyncedAt: null };
    const { container, calls, click, field } = await mount(t, [
        Response.json({ profile: null, canManageIntegrations: true }),
        Response.json({ profile: unsynced }), Response.json({ profile: { ...unsynced, profileId: 987 } }),
        Response.json({ status: 'ok', upserted: 12 }), Response.json({ profile: { ...profile, profileId: 987 }, canManageIntegrations: true }),
        Response.json({ profile: null }),
    ]);
    field('account_id').value = '123';
    field('profile_id').value = '456';
    field('host_aliases').value = ' go.example.com, www.go.example.com, ';
    await click('Save mapping');
    assert.deepEqual(calls[1], { url: endpoint, method: 'PUT', body: {
        account_id: 123, profile_id: 456, host_aliases: ['go.example.com', 'www.go.example.com'],
    } });
    assert.match(container.textContent!, /Never synced/);
    await click('Edit mapping');
    assert.equal(field('host_aliases').value, 'go.example.com');
    field('profile_id').value = '987';
    await click('Save mapping');
    assert.match(container.textContent!, /987/);
    await click('Sync now');
    assert.equal(calls[3].url, endpoint + '/sync');
    assert.equal(calls[3].method, 'POST');
    assert.equal(calls[4].method, 'GET');
    assert.match(container.textContent!, /12 leads processed/);
    assert.equal(container.querySelector('time')?.dateTime, profile.lastSyncedAt);
    let confirmed = false;
    t.mock.method(window, 'confirm', () => confirmed);
    await click('Disconnect');
    assert.equal(calls.length, 5);
    confirmed = true;
    await click('Disconnect');
    assert.deepEqual(calls[5], { method: 'DELETE', url: endpoint, body: undefined });
    assert.match(container.textContent!, /Not mapped/);
    assert.equal(field('account_id').value, '');
});

test('WhatConverts reports a 410 sync failure and preserves the saved profile', async t => {
    const { container, click } = await mount(t, [
        Response.json({ profile, canManageIntegrations: true }),
        Response.json({ status: 'invalid_profile_410', error: 'Profile unreadable.' }, { status: 410 }),
    ]);
    await click('Sync now');
    assert.match(container.textContent!, /profile invalid or unavailable \(410\)/);
    assert.match(container.querySelector('[role=alert]')!.textContent!, /Profile unreadable/);
    assert.match(container.textContent!, /456/);
});

test('WhatConverts shows migration 190 guidance for a 503 on load', async t => {
    const { container } = await mount(t, [
        Response.json({ error: 'WhatConverts storage is unavailable. Apply migration 190.' }, { status: 503 }),
    ]);
    assert.match(container.querySelector('[role=alert]')!.textContent!, /migration 190/);
    assert.equal(container.querySelector('input, button'), null);
});

test('WhatConverts surfaces disabled sync and removes write controls after a 403', async t => {
    const { container, click } = await mount(t, [
        Response.json({ profile, canManageIntegrations: true }),
        Response.json({ error: 'WhatConverts sync is disabled or not configured.' }, { status: 503 }),
        Response.json({ error: 'Forbidden' }, { status: 403 }),
    ]);
    await click('Sync now');
    assert.match(container.querySelector('[role=alert]')!.textContent!, /disabled or not configured/);
    await click('Sync now');
    assert.match(container.textContent!, /Forbidden/);
    assert.equal(container.querySelector('input, button'), null);
});
