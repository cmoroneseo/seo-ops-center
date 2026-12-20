import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Leads, LeadsSummary } from '@/components/approved/Leads';
import { aggregateLeads, type LeadsReport, type SeoLeadRow } from './leads';

const span = { start: '2026-09-01', end: '2026-09-02' };
const lead: SeoLeadRow = {
    lead_id: 1, date_created: '2026-09-01T13:00:00Z', lead_date_pt: span.start, channel_bucket: 'organic',
    landing_host: 'example.test', landing_path: '/Hello', page_key: 'example.test/hello', lead_type: 'Phone Call',
    is_qualified_call: true, call_duration_seconds: 68, answer_status: 'Answered', phone_name: 'Search',
    lead_source: 'google', spam: false, duplicate: false,
};
function report(covered = true): LeadsReport {
    const windows = { ...span, priorStart: '2026-08-30', priorEnd: '2026-08-31', isWindowCovered: covered,
        omittedIncompleteToday: false, isPriorWindowCovered: false };
    return {
        ...windows, connected: true, syncStatus: 'ok', lastSyncedAt: '2026-09-03T15:00:00Z', lastError: null,
        syncedRanges: [], canManageIntegrations: false, canTrackPages: true,
        ...aggregateLeads([lead, { ...lead, lead_id: 2, channel_bucket: 'gbp', landing_path: null,
            page_key: null, is_qualified_call: false, answer_status: 'Missed' },
        { ...lead, lead_id: 3, channel_bucket: 'ai', lead_source: 'gemini',
            is_qualified_call: false }], windows, new Set()),
    };
}

async function mount(t: TestContext, data: unknown, summary = false) {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/workspace/client' });
    dom.window.HTMLElement.prototype.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 840, 245);
    const globals = { React, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
        SVGElement: dom.window.SVGElement, requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(cb, 0),
        cancelAnimationFrame: clearTimeout, self: dom.window, window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
        ResizeObserver: class { observe() {} disconnect() {} unobserve() {} } };
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, globals);
    const calls: { url: string; body?: Record<string, string> }[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return Response.json(data);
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
    await act(async () => root.render(summary
        ? createElement(LeadsSummary, { clientId: 'client', days: 7, href: '/workspace/client?source=leads&days=7' })
        : createElement(Leads, { clientId: 'client', span })));
    async function click(label: string) {
        const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent === label);
        assert.ok(button, label);
        await act(async () => button.click());
    }
    return { container, click, calls };
}

test('feed and trend filter locally, non-managers can track a page when authorized', async t => {
    const { container, click, calls } = await mount(t, report());
    assert.match(container.textContent!, /Direct GBP call/);
    assert.doesNotMatch(container.textContent!, /Sync now|Backfill|Spam|Duplicates/);
    assert.ok(container.querySelector('.recharts-bar-rectangle path'));
    await click('Forms');
    assert.match(container.textContent!, /No leads match this selection/);
    await click('Calls');
    await click('Organic');
    assert.doesNotMatch(container.textContent!, /Direct GBP call/);
    await click('All SEO');
    assert.equal(calls.length, 1);
    await click('+ Track page');
    assert.equal(calls[1].url, '/api/search-reporting/tracked-pages?clientId=client');
    assert.equal(calls[1].body?.url, 'https://example.test/Hello');
    assert.equal(calls[1].body?.action, 'add-url');
    assert.doesNotMatch(container.textContent!, /Untracked|Track page/);
});

test('uncovered manager view shows dashes and backfills 90 Pacific days ending after the selected end', async t => {
    const { container, click, calls } = await mount(t, { ...report(false), canManageIntegrations: true });
    assert.doesNotMatch(container.textContent!, /0 calls|0 forms|0%/);
    await click('Backfill 90d');
    assert.equal(calls[1].url, '/api/clients/client/whatconverts/sync');
    assert.equal(Date.parse(calls[1].body!.endDateIso), Date.parse('2026-09-03T07:00:00Z'));
    assert.equal(Date.parse(calls[1].body!.startDateIso), Date.parse('2026-06-05T07:00:00Z'));
    assert.equal(calls[2].url, calls[0].url);
});

test('Overview fetches only summary data, shows unavailable and retains the selected range in its link', async t => {
    const { container, calls } = await mount(t, { summary: null }, true);
    assert.match(calls[0].url, /summary=1/);
    assert.match(container.textContent!, /SEO Leads.*—/);
    assert.equal(container.querySelector('a')?.getAttribute('href'), '/workspace/client?source=leads&days=7');
});

test('Overview rolls AI into the total when the count is above zero', async t => {
    const { container } = await mount(t, { summary: { total: 6, organic: 3, gbp: 2, ai: 1 } }, true);
    assert.match(container.textContent!, /Organic 3 · GBP 2 · AI 1/);
});

test('Overview hides the AI breakdown when the AI count is zero', async t => {
    const { container } = await mount(t, { summary: { total: 5, organic: 3, gbp: 2, ai: 0 } }, true);
    assert.match(container.textContent!, /Organic 3 · GBP 2/);
    assert.doesNotMatch(container.textContent!, /AI /);
});


test('viewers see the table without tracking or integration actions', async t => {
    const { container } = await mount(t, { ...report(), canTrackPages: false });
    assert.match(container.textContent!, /Untracked/);
    assert.doesNotMatch(container.textContent!, /Track page|Sync now|Backfill/);
});

test('an invalid profile links managers to integrations and never renders stale counts', async t => {
    const { container } = await mount(t, { ...report(false), syncStatus: 'invalid_profile_410', canManageIntegrations: true });
    assert.match(container.textContent!, /410/);
    assert.equal(container.querySelector('a')?.getAttribute('href'), '/workspace/client?tab=integrations');
    assert.equal(container.querySelector('.leadKpis strong')?.textContent, '—');
    assert.equal(container.querySelector('table'), null);
});

test('lead KPI breakdowns inflect each count independently', async t => {
    const data = report();
    Object.assign(data.kpis!.total, { calls: 2, forms: 2, textMessages: 2, qualifiedCalls: 2 });
    Object.assign(data.kpis!.organic, { calls: 1, forms: 1, textMessages: 1, qualifiedCalls: 1 });
    const { container } = await mount(t, data);
    const cards = container.querySelectorAll('.leadKpis small');
    assert.match(cards[0].textContent!, /2 calls · 2 forms · 2 texts2 qualified calls$/);
    assert.match(cards[1].textContent!, /1 call · 1 form · 1 text1 qualified call$/);
    assert.match(cards[2].textContent!, /0 forms · 0 texts0 qualified calls$/);
});

test('Leads tab shows AI Search KPIs, filter, chart series, landing-page column and source badge', async t => {
    const { container, click } = await mount(t, report());
    assert.deepEqual([...container.querySelectorAll('.leadKpis h3')].map(el => el.textContent),
        ['Total SEO Leads', 'Organic SEO', 'GBP', 'AI Search', 'Call answer & qualified rate']);
    assert.match(container.textContent!, /All SEO/);
    assert.match(container.textContent!, /AI Search/);
    assert.ok([...container.querySelectorAll('td small')].some(el => el.textContent === 'gemini'));
    assert.ok([...container.querySelectorAll('th')].some(th => th.textContent === 'AI'));
    assert.match(container.querySelector('details')?.textContent ?? '', /View daily leads/);
    assert.deepEqual([...container.querySelectorAll('details thead th')].map(el => el.textContent),
        ['Date (PT)', 'Organic SEO', 'GBP', 'AI Search']);
    await click('AI Search');
    assert.ok([...container.querySelectorAll('td small')].some(el => el.textContent === 'gemini'));
    assert.doesNotMatch(container.textContent!, /Direct GBP call/);
});
