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
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(origin + '/dashboard');
    await page.getByRole('button', { name: 'Operations' }).click();
    await page.getByRole('button', { name: 'Back to Classic' }).click();
    await page.getByRole('button', { name: 'Open redesigned workspace' }).waitFor();
    assert.equal(await page.locator('.approved.navigation').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS owner redesign routes in light and dark at 1440 and 390, Monthly Work without Search Console, campaign Overview/Results saved-only, Back to Classic');
}
