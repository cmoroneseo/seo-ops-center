import assert from 'node:assert/strict';
import { join } from 'node:path';
import { clientA } from './mock-supabase.mjs';

const HISTORY = '/api/integrations/google/gsc/history';
const STATUS = '/api/integrations/status';

// Stands in for the app's integration routes while campaign Overview/Results are
// open. Status reports a selected property so the views do read history; history
// answers only a saved-only read (savedOnly=1) and refuses anything else, and
// every request is recorded so the walk-through can prove none could sync.
function savedOnlyIntegrations(recorded) {
    return route => {
        const request = route.request();
        const url = new URL(request.url());
        recorded.push({ method: request.method(), path: url.pathname, savedOnly: url.searchParams.get('savedOnly') });
        if (request.method() !== 'GET') return route.fulfill({ status: 405, json: { error: 'Only saved-data reads are allowed here' } });
        if (url.pathname === STATUS) {
            return route.fulfill({ json: { integrations: [{ service: 'gsc', syncStatus: 'active', selectedProperty: 'sc-domain:smoke.test' }] } });
        }
        if (url.pathname === HISTORY && url.searchParams.get('savedOnly') === '1') {
            return route.fulfill({ json: {
                connectionHealth: 'connected', property: 'sc-domain:smoke.test',
                start: url.searchParams.get('start'), end: url.searchParams.get('end'), grain: url.searchParams.get('grain'),
                days: [], missingDates: [], rows: [], nextOffset: null, coverageNote: '',
                savedOnly: true, lastSyncedAt: null, latestDataDate: null, empty: true,
            } });
        }
        return route.fulfill({ status: 500, json: { error: 'Sync-capable request from a saved-only view' } });
    };
}

// Two stage-list rows (one open with a due date, one done) so the Work tab
// renders its real panel, filter chips, checkboxes and dates.
const STAGE_TASKS = [
    { id: 'smoke-plan-open', title: 'Refresh service page copy', status: 'todo', position: 1, parentTaskId: null, createdAt: '2026-12-01T00:00:00Z', category: 'content', basecamp: false, recurring: false, dueDate: '2026-12-20', assigneeIds: [], priority: 'high', blockedReason: '', description: '', estimatedHours: 2 },
    { id: 'smoke-plan-done', title: 'Fix broken internal links', status: 'done', position: 2, parentTaskId: null, createdAt: '2026-12-01T00:00:00Z', category: 'technical', basecamp: false, recurring: false, dueDate: '2026-12-05', completedAt: '2026-12-04T17:00:00Z', assigneeIds: [], priority: 'medium', blockedReason: '', description: '', estimatedHours: 1 },
];

// Runs in the page. For every visible text element and every painted surface
// inside the campaign frame, resolve the colour actually behind it (alpha
// blended up the tree) and report WCAG contrast and surface luminance.
function measureCampaignContrast(selectors) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const rgba = value => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = '#000';
        ctx.fillStyle = value;
        ctx.fillRect(0, 0, 1, 1);
        // ImageData is straight (unpremultiplied) sRGB, whatever syntax the computed value used.
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
    };
    const over = (top, bottom) => [0, 1, 2].map(i => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);
    const lum = ([r, g, b]) => {
        const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const backdrop = element => {
        const layers = [];
        for (let node = element; node; node = node.parentElement) {
            const color = rgba(getComputedStyle(node).backgroundColor);
            if (color[3] > 0) layers.push(color);
            if (color[3] >= 1) break;
        }
        return layers.reduceRight((below, layer) => over(layer, below), [255, 255, 255, 1]);
    };
    const visible = el => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && !el.closest('.sr-only,[aria-hidden="true"]');
    };
    const describe = el => (el.tagName.toLowerCase() + (el.getAttribute('data-plan-open') ? '[' + el.getAttribute('data-plan-open') + ']' : '') + ' "' + (el.textContent ?? '').trim().slice(0, 40) + '"');
    const frame = document.querySelector('[data-ops-page="roadmap"]');
    if (!frame) return { error: 'campaign frame missing' };
    const text = [];
    for (const el of frame.querySelectorAll('*')) {
        if (!visible(el)) continue;
        const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
        if (!own || el.closest('button:disabled')) continue;
        text.push({ what: describe(el), ratio: ratio(rgba(getComputedStyle(el).color), backdrop(el)) });
    }
    const surfaces = [];
    for (const el of [frame, ...frame.querySelectorAll('*')]) {
        if (!visible(el)) continue;
        const color = rgba(getComputedStyle(el).backgroundColor);
        if (color[3] >= 0.9) surfaces.push({ what: describe(el), luminance: lum(color) });
    }
    const sample = {};
    for (const [key, selector] of Object.entries(selectors)) {
        const el = [...frame.querySelectorAll(selector)].find(visible);
        if (!el) { sample[key] = null; continue; }
        const style = getComputedStyle(el);
        const bg = backdrop(el);
        sample[key] = {
            ratio: ratio(rgba(style.color), bg),
            border: style.borderTopWidth !== '0px' ? ratio(rgba(style.borderTopColor), backdrop(el.parentElement)) : null,
            backdrop: lum(bg),
        };
    }
    return {
        heading: frame.querySelector('h1')?.textContent?.trim(),
        crumb: frame.querySelector('nav[aria-label="Breadcrumb"] li:last-child')?.textContent?.trim(),
        frame: lum(backdrop(frame)),
        text,
        surfaces,
        sample,
    };
}

// Dark mode campaign tabs at 1440 and 390: the panel is a dark surface, no
// element paints a light surface, and every visible text element (body copy,
// filter chips, checkbox labels, due dates) clears WCAG AA 4.5:1 against the
// colour actually behind it. Checkbox outlines clear 3:1 (non-text contrast).
async function checkDarkCampaignContrast(page, { origin, outDir, client }) {
    const stageList = route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/availability')) return route.fulfill({ json: { enabled: true } });
        if (route.request().method() === 'GET') return route.fulfill({ json: { tasks: STAGE_TASKS, basecampAccountId: null } });
        return route.fulfill({ status: 405, json: { error: 'Read-only smoke' } });
    };
    await page.evaluate(() => localStorage.setItem('theme', 'dark'));
    const labels = { overview: 'Overview', roadmap: 'Roadmap', work: 'Work', results: 'Results' };
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 980 });
        for (const view of ['work', 'roadmap', 'overview', 'results']) {
            const integrations = [];
            const saved = savedOnlyIntegrations(integrations);
            await page.route('**/api/integrations/**', saved);
            await page.route('**/api/seo-plan/stage-list/**', stageList);
            await page.goto(`${origin}${client}?tab=campaign-workspace&campaignView=${view}`);
            await page.locator('[data-ops-page="roadmap"] h1').waitFor();
            if (view === 'work') await page.locator('[data-plan-row="smoke-plan-open"]').waitFor();
            await page.waitForLoadState('networkidle').catch(() => {});
            const result = await page.evaluate(measureCampaignContrast, {
                panel: '[data-plan-section]',
                title: '[data-plan-open="title"]',
                chip: '[data-plan-filter]',
                checkbox: '[data-plan-check="open"]',
                date: '[data-plan-due]',
            });
            await page.unroute('**/api/integrations/**', saved);
            await page.unroute('**/api/seo-plan/stage-list/**', stageList);
            await page.screenshot({ path: join(outDir, `design-dark-contrast-${width}-${view}.png`), fullPage: true });
            const where = `dark ${width} ${view}`;
            assert.equal(result.error, undefined, where);
            assert.equal(result.heading, labels[view], `${where} heading matches the selected tab`);
            assert.equal(result.crumb, labels[view], `${where} breadcrumb matches the selected tab`);
            assert.ok(result.frame < 0.05, `${where} campaign canvas is dark (luminance ${result.frame.toFixed(3)})`);
            const light = result.surfaces.filter(s => s.luminance > 0.4);
            assert.deepEqual(light, [], `${where} painted a light surface`);
            const low = result.text.filter(t => t.ratio < 4.5).map(t => `${t.what} ${t.ratio.toFixed(2)}:1`);
            assert.deepEqual(low, [], `${where} text below 4.5:1`);
            assert.ok(result.text.length > 5, `${where} sampled text`);
            if (view === 'work') {
                const { panel, title, chip, checkbox, date } = result.sample;
                for (const [key, value] of Object.entries({ panel, title, chip, date })) assert.ok(value, `${where} has ${key}`);
                assert.ok(panel.backdrop < 0.05, `${where} panel is dark (luminance ${panel.backdrop.toFixed(3)})`);
                for (const [key, value] of Object.entries({ title, chip, date })) assert.ok(value.ratio >= 4.5, `${where} ${key} ${value.ratio.toFixed(2)}:1`);
                assert.ok(checkbox && checkbox.border >= 3, `${where} checkbox outline ${checkbox?.border?.toFixed(2)}:1`);
            }
        }
    }
    console.log('PASS dark campaign Work/Roadmap/Overview/Results at 1440 and 390: dark panel, no light surface, text >= 4.5:1, checkbox outline >= 3:1, heading and breadcrumb match the tab');
}

// Owner redesign walk-through against the disposable server: opt in, visit the
// main staff and client routes in light and dark at desktop and 390px, check the
// neutral canvases and mobile overflow, confirm Monthly Work makes no Search
// Console request and campaign Overview/Results make only saved-data reads,
// then leave with Back to Classic.
export async function checkOwnerDesign(context, { origin, outDir }) {
    const page = await context.newPage();
    const errors = [];
    const gsc = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
        const path = new URL(r.url()).pathname;
        if (path.startsWith('/api/integrations/google/gsc/')) gsc.push(path);
    });
    page.setDefaultTimeout(15000);
    const client = '/workspace/' + clientA.id;
    const routes = [
        ['overview', '/dashboard'],
        ['clients', '/workspace'],
        ['client', client],
        ['content', client + '?tab=overview&studio=planner'],
        ['delivery', client + '?tab=deliverables'],
        ['monthly-work', client + '?tab=campaign-workspace&campaignView=work'],
        ['campaign-overview', client + '?tab=campaign-workspace&campaignView=overview'],
        ['campaign-results', client + '?tab=campaign-workspace&campaignView=results'],
        ['tasks', '/tasks'],
        ['deliverables', '/deliverables'],
        ['reports', '/reports'],
    ];
    await page.goto(origin + '/dashboard');
    await page.getByRole('button', { name: 'Open redesigned workspace' }).click();
    await page.locator('.approved.navigation').waitFor();
    const canvas = { light: 'rgb(246, 248, 252)', dark: 'rgb(11, 11, 12)' };
    for (const theme of ['light', 'dark']) {
        await page.evaluate(value => localStorage.setItem('theme', value), theme);
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 980 });
            for (const [name, path] of routes) {
                const before = gsc.length;
                const campaign = name === 'campaign-overview' || name === 'campaign-results';
                const integrations = [];
                const handler = savedOnlyIntegrations(integrations);
                if (campaign) await page.route('**/api/integrations/**', handler);
                await page.goto(origin + path);
                await page.locator('main').waitFor();
                await page.waitForLoadState('networkidle').catch(() => {});
                if (campaign) {
                    await page.getByText('No saved Search Console data yet. Nothing is requested from Google while you view this page.').first().waitFor();
                    await page.unroute('**/api/integrations/**', handler);
                    const history = integrations.filter(r => r.path === HISTORY);
                    assert.ok(history.length > 0, `${name} read saved Search Console history`);
                    assert.deepEqual(integrations.filter(r => r.method !== 'GET'), [], `${name} made a non-GET integration request`);
                    assert.deepEqual(history.filter(r => r.savedOnly !== '1'), [], `${name} made a history request without savedOnly=1`);
                    assert.deepEqual(integrations.filter(r => r.path !== HISTORY && r.path !== STATUS), [], `${name} called another integration route`);
                    assert.equal(await page.locator('[data-region="sitewide"][data-clicks]').count(), 0, `${name} showed a click count with no saved data`);
                }
                const shell = await page.evaluate(() => {
                    const root = document.querySelector('.ops-preview');
                    return {
                        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
                        background: root && getComputedStyle(root).backgroundColor,
                        overflow: document.documentElement.scrollWidth - innerWidth,
                    };
                });
                assert.equal(shell.theme, theme, name);
                assert.equal(shell.background, canvas[theme], `${name} ${theme} canvas`);
                if (width === 390) assert.ok(shell.overflow <= 1, `${name} overflows ${shell.overflow}px at 390`);
                if (name === 'monthly-work') assert.equal(gsc.length, before, 'Monthly Work requested Search Console');
                if (name === 'delivery') {
                    const content = page.getByRole('navigation', { name: 'Client shortcuts' }).getByRole('link', { name: 'Content', exact: true });
                    assert.match(await content.getAttribute('href'), new RegExp(clientA.id + '\\?tab=overview&studio=planner'));
                }
                await page.screenshot({ path: join(outDir, `design-${theme}-${width}-${name}.png`) });
            }
        }
    }
    await checkDarkCampaignContrast(page, { origin, outDir, client });
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(origin + '/dashboard');
    await page.getByRole('button', { name: 'Operations' }).click();
    await page.getByRole('button', { name: 'Back to Classic' }).click();
    await page.getByRole('button', { name: 'Open redesigned workspace' }).waitFor();
    assert.equal(await page.locator('.approved.navigation').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS owner redesign routes in light and dark at 1440 and 390, Monthly Work without Search Console, campaign Overview/Results saved-only, Back to Classic');
}
