import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { TeamInviteForm } from '../../components/settings/TeamInviteForm.tsx';

(globalThis as typeof globalThis & { React: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('Add Member explains the roles, defaults to Member, and submits the selected Viewer role', async (t) => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    const originalFormData = globalThis.FormData;
    globalThis.FormData = dom.window.FormData;
    const requests: { url: RequestInfo | URL; init?: RequestInit }[] = [];
    t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        requests.push({ url, init });
        return Response.json({ success: true });
    });
    const onInvited = t.mock.fn();
    const root = createRoot(document.body);

    try {
        await act(async () => {
            root.render(createElement(TeamInviteForm, { organizationId: 'org-a', onInvited }));
        });

        const form = document.querySelector('form');
        const role = form?.querySelector('select');
        const email = form?.querySelector('input[type="email"]');
        const submit = form?.querySelector('button');
        assert.ok(role instanceof dom.window.HTMLSelectElement);
        assert.ok(email instanceof dom.window.HTMLInputElement);
        assert.ok(submit instanceof dom.window.HTMLButtonElement);
        assert.equal(role.labels?.[0]?.textContent, 'Role');
        assert.deepEqual(Array.from(role.options, option => option.text), ['Member', 'Viewer']);
        assert.equal(role.value, 'member');
        assert.match(form?.textContent ?? '', /We'll email them an invite to join this organization\. Members can do day-to-day work\. Viewers can look, but they can't make changes\./);
        assert.equal(submit.textContent?.trim(), 'Add Member');

        const row = email.parentElement;
        assert.ok(form?.classList.contains('min-w-0'));
        assert.ok(row?.classList.contains('flex-col'));
        assert.ok(row.classList.contains('sm:flex-row'));
        assert.ok(email.classList.contains('w-full'));
        assert.ok(email.classList.contains('min-w-0'));
        assert.ok(!email.classList.contains('min-w-48'));
        assert.doesNotMatch(`${form.className} ${row.className}`, /w-\[\d+(?:\.\d+)?px\]/);

        email.value = 'new@example.com';
        role.value = 'viewer';
        await act(async () => { submit.click(); });

        assert.equal(requests.length, 1);
        const { url, init } = requests[0];
        assert.equal(url, '/api/invite');
        assert.equal(init?.method, 'POST');
        assert.deepEqual(JSON.parse(String(init?.body)), {
            email: 'new@example.com',
            organizationId: 'org-a',
            role: 'viewer',
        });
        assert.match(form?.textContent ?? '', /Invitation sent!/);
        assert.equal(onInvited.mock.callCount(), 1);
    } finally {
        await act(async () => { root.unmount(); });
        globalThis.FormData = originalFormData;
        dom.window.close();
    }
});

test('the Settings wrapper, general grid, and Team card can shrink', () => {
    const page = readFileSync('app/(dashboard)/settings/page.tsx', 'utf8');
    assert.match(page, /className="space-y-8 [^"]*\bw-full\b[^"]*\bmin-w-0\b[^"]*\bmax-w-4xl\b/);
    assert.match(page, /activeTab === 'general' && \(\s*<div className="grid [^"]*\bmin-w-0\b/);
    assert.match(page, /\{\/\* Team \*\/\}\s*<div className="[^"]*\bmin-w-0\b/);
});
